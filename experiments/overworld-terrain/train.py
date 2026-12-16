"""Train or evaluate a conditional CNN on the game's overworld terrain (offline)."""
import argparse
import base64
import json
import math
import subprocess
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


HERE = Path(__file__).resolve().parent
CHECKPOINT = HERE / "terrain.pt"


def game(*args, payload=None):
    output = subprocess.run(
        ["node", str(HERE / "sections.js"), *map(str, args)], check=True,
        input=json.dumps(payload) if payload is not None else None,
        stdout=subprocess.PIPE, text=True,
    )
    return json.loads(output.stdout)


class TerrainNet(nn.Sequential):
    def __init__(self, kinds):
        # Dilated convolutions let a tile see the hints on both banks of a river.
        layers = []
        channels = len(kinds)
        for dilation in (1, 2, 4, 2, 1):
            layers.extend([nn.Conv2d(channels, 32, 3, padding=dilation, dilation=dilation), nn.ReLU()])
            channels = 32
        # Bridges and entrances are specified by the sketch.
        layers.append(nn.Conv2d(channels, kinds.index("bridge"), 1))
        super().__init__(*layers)


def sketches(rows, kinds, spacing, bridge_banks=False):
    terrain = torch.tensor([row["terrain"] for row in rows])
    known = terrain >= kinds.index("bridge")
    if bridge_banks:
        deck = terrain == kinds.index("bridge")
        known[:, 1:] |= deck[:, :-1]
        known[:, :-1] |= deck[:, 1:]
        known[:, :, 1:] |= deck[:, :, :-1]
        known[:, :, :-1] |= deck[:, :, 1:]
    known[:, [0, -1], :] = True
    known[:, :, [0, -1]] = True
    known[:, spacing//2::spacing, spacing//2::spacing] = True
    for i, row in enumerate(rows):
        if row["entrance"]:
            x, y = row["entrance"]["x"], row["entrance"]["y"]
            known[i, y-1:y+2, x-1:x+2] = True
    hints = F.one_hot(terrain, len(kinds)).permute(0, 3, 1, 2).float() * known[:, None]
    return hints, known, terrain


def terrain_loss(logits, hints, known, terrain, kinds, bridge_weight, water_penalty):
    bridge = hints[:, kinds.index("bridge"):kinds.index("bridge")+1]
    # The banks and approaches determine whether a specified bridge works.
    near_bridge = F.max_pool2d(bridge, 3, stride=1, padding=1).squeeze(1)
    weights = (~known) * (1 + bridge_weight * near_bridge)
    lake, ocean = kinds.index("water"), kinds.index("ocean")
    errors = F.cross_entropy(logits, terrain.masked_fill(known, -100), reduction="none")
    tile_loss = (errors * weights).sum() / weights.sum()
    probs = torch.where(known[:, None], hints[:, :logits.size(1)], logits.softmax(1))
    dry = F.pad(1 - probs[:, lake] - probs[:, ocean], (1, 1, 1, 1), value=1)
    isolated = (probs[:, lake] * dry[:, :-2, 1:-1] * dry[:, 2:, 1:-1]
                * dry[:, 1:-1, :-2] * dry[:, 1:-1, 2:])
    return tile_loss + water_penalty * isolated.mean()


def fit(model, tensors, kinds, args, device, on_epoch):
    hints, known, terrain = (t.to(device) for t in tensors)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
    for epoch in range(1, args.epochs + 1):
        losses = []
        for batch in torch.randperm(len(terrain)).split(32):
            logits = model(hints[batch])
            optimizer.zero_grad()
            loss = terrain_loss(logits, hints[batch], known[batch], terrain[batch], kinds,
                                args.bridge_weight, args.water_penalty)
            loss.backward()
            optimizer.step()
            losses.append(loss.detach() * len(batch))
        on_epoch(epoch, (sum(losses) / len(terrain)).item())


def nearest_fill(terrain, known, bridge_id):
    # Copy the nearest known ordinary terrain. Structures stay at their supplied sites.
    result = terrain.copy()
    for grid, mask in zip(result, known):
        sources = np.argwhere(mask & (grid < bridge_id))
        targets = np.argwhere(~mask)
        distances = ((targets[:, None] - sources) ** 2).sum(axis=2)
        nearest = sources[distances.argmin(axis=1)]
        grid[~mask] = grid[nearest[:, 0], nearest[:, 1]]
    return result


def evaluate(model, rows, kinds, device, spacing, bias):
    hints, known, terrain = sketches(rows, kinds, spacing)
    model.eval()
    with torch.no_grad():
        inferred = torch.cat([(model(batch.to(device)) + bias).argmax(1).cpu() for batch in hints.split(32)])
    predicted = torch.where(known, terrain, inferred).numpy()
    mask, truth = known.numpy(), terrain.numpy()
    nearest = nearest_fill(truth, mask, kinds.index("bridge"))
    scores = game("score", payload=[
        {"index": row["index"], "predictions": {"nearest": base.tolist(), "network": pred.tolist()}}
        for row, base, pred in zip(rows, nearest, predicted)
    ])
    print(f"{len(rows)} held-out worlds, {(~mask).sum()} hidden tiles ({(~mask).mean():.1%})")
    metrics = {}
    for name, grids in [("source", truth), ("nearest", nearest), ("network", predicted)]:
        count = {key: sum(result[name][key] for result in scores) for key in scores[0][name]}
        print(f'{name:8}  all rules {count["pass"]}/{len(rows)}, isolated water {count["isolatedWater"]}, '
              f'invalid bridge maps {count["badBridge"]}/{count["hasBridge"]}, '
              f'cut-off caves {count["cutOffCave"]}/{count["hasCave"]}')
        metrics[name] = count
        if name != "source":
            correct = (grids == truth) & ~mask
            count["accuracy"] = correct.sum() / (~mask).sum()
            print(f'          hidden tile accuracy {correct.sum() / (~mask).sum():.1%}')
    return metrics, scores


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evaluate", action="store_true", help="load the checkpoint and skip training")
    parser.add_argument("--checkpoint", type=Path, default=CHECKPOINT)
    parser.add_argument("--train-worlds", type=int, default=512)
    parser.add_argument("--test-worlds", type=int, default=128)
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--spacing", type=int, choices=range(2, 9), help="distance in tiles between terrain hints")
    parser.add_argument("--forest-bias", type=float, default=0)
    parser.add_argument("--water-bias", type=float, default=0)
    parser.add_argument("--rock-bias", type=float, default=0)
    parser.add_argument("--bridge-weight", type=float, default=5)
    parser.add_argument("--water-penalty", type=float, default=4)
    parser.add_argument("--learning-rate", type=float, default=0.002)
    parser.add_argument("--test-start", type=int, help="first held-out world index (defaults to end of training set)")
    parser.add_argument("--dashboard-state", type=Path, help="publish live maps, loss and evaluation as JSON")
    args = parser.parse_args()
    if min(args.train_worlds, args.test_worlds, args.epochs) < 1:
        parser.error("sample counts and epochs must be positive")
    if not (0 < args.learning_rate <= 1 and 0 <= args.bridge_weight <= 100 and 0 <= args.water_penalty <= 100
            and all(-2 <= bias <= 2 for bias in (args.forest_bias, args.water_bias, args.rock_bias))):
        parser.error("invalid training weight, learning rate or terrain bias")
    torch.manual_seed(731)
    torch.set_num_threads(4)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if args.evaluate:
        saved = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
        kinds, training_size = saved["kinds"], saved["train_worlds"]
    else:
        training_size = args.train_worlds
    training = saved.get("training", {}) if args.evaluate else {}
    training = {"spacing": training.get("spacing", 4 if args.evaluate else args.spacing or 4),
                "bridgeWeight": training.get("bridgeWeight", args.bridge_weight),
                "waterPenalty": training.get("waterPenalty", args.water_penalty),
                "learningRate": training.get("learningRate", args.learning_rate)}
    spacing = args.spacing or training["spacing"]
    first = training_size if args.test_start is None else args.test_start
    if first < training_size or first + args.test_worlds > 2**32:
        parser.error("evaluation indices must be held out and fit within the seed permutation")

    state = {"phase": "Preparing samples", "device": device, "trainWorlds": training_size,
             "testWorlds": args.test_worlds, "prepared": 0, "epochs": args.epochs,
             "testStart": first, "training": training, "spacing": spacing,
             "bias": {"forest": args.forest_bias, "water": args.water_bias, "rock": args.rock_bias},
             "samples": [], "history": [], "metrics": {}}

    def publish(phase):
        state["phase"] = phase
        if args.dashboard_state:
            temp = args.dashboard_state.with_suffix(".tmp")
            temp.write_text(json.dumps(state, separators=(",", ":")), encoding="utf-8")
            temp.replace(args.dashboard_state)

    publish("Preparing samples")
    probes = game("data", first, min(8, args.test_worlds))
    if args.evaluate and kinds != probes["kinds"]:
        raise ValueError("checkpoint terrain classes differ from generator")
    kinds = probes["kinds"]
    model = TerrainNet(kinds).to(device)
    shifts = {"tree": args.forest_bias, "water": args.water_bias, "ocean": args.water_bias, "rock": args.rock_bias}
    bias = torch.tensor([shifts.get(kind, 0) * math.log(2) for kind in kinds[:kinds.index("bridge")]],
                        device=device).view(1, -1, 1, 1)
    hints, known, truth = sketches(probes["rows"], kinds, spacing)
    state.update(width=truth.shape[2], height=truth.shape[1], kinds=kinds)

    def pack(grid):
        return "".join("." if tile < 0 else str(tile) for tile in grid.flatten().tolist())

    for row, mask, target in zip(probes["rows"], known, truth):
        state["samples"].append({"seed": row["seed"], "section": row["section"],
                                 "sketch": pack(target.masked_fill(~mask, -1)), "reference": pack(target)})

    def record(epoch, loss):
        if not args.dashboard_state:
            return
        with torch.no_grad():
            logits = model(hints.to(device))
            prediction = torch.where(known, truth, (logits + bias).argmax(1).cpu())
            if args.evaluate or epoch == args.epochs:
                for sample, grid in zip(state["samples"], logits.permute(0, 2, 3, 1).cpu().numpy()):
                    sample["logits"] = base64.b64encode(grid.astype("<f4").tobytes()).decode("ascii")
        state["history"].append({"epoch": epoch, "loss": loss, "maps": [pack(grid) for grid in prediction]})
        publish("Training" if epoch else "Generating training maps")

    if args.evaluate:
        model.load_state_dict(saved["weights"])
        state["epochs"] = saved["epochs"]
        record(saved["epochs"], None)
    else:
        record(0, None)
        training_rows = []
        print(f"Generating {training_size} training sections...", flush=True)
        for start in range(0, training_size, 32):
            training_rows.extend(game("training-data", start, min(32, training_size-start))["rows"])
            state["prepared"] = len(training_rows)
            publish("Generating training maps")
        print(f"Training on {device}...", flush=True)
        publish("Training")
        fit(model, sketches(training_rows, kinds, spacing), kinds, args, device, record)
        torch.save({"validated_training": True, "kinds": kinds, "train_worlds": training_size, "epochs": args.epochs,
                    "training": training,
                    "weights": model.cpu().state_dict()}, args.checkpoint)
        model.to(device)
    publish("Checking constraints")
    print(f"Evaluating {args.test_worlds} held-out sections...", flush=True)
    rows = probes["rows"]
    if len(rows) < args.test_worlds:
        rows.extend(game("data", first + len(rows), args.test_worlds - len(rows))["rows"])
    state["metrics"], scores = evaluate(model, rows, kinds, device, spacing, bias)
    for sample, score in zip(state["samples"], scores):
        sample["rules"] = score["network"]
    publish("Complete")


if __name__ == "__main__":
    main()
