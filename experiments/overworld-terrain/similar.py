"""Generate and check new overworld sections against examples liked in the dashboard."""
import json
import sys

import numpy as np
import torch

from train import TerrainNet, game, sketches


def descriptors(grids, classes):
    # Coverage, patch boundaries and a coarse layout distinguish e.g. an open
    # lake, a ragged shoreline and lots of small pools at similar water coverage.
    tiles = np.eye(classes, dtype=np.float32)[grids]
    coverage = tiles.mean(axis=(1, 2))
    horizontal = np.abs(np.diff(tiles, axis=2)).mean(axis=(1, 2))
    vertical = np.abs(np.diff(tiles, axis=1)).mean(axis=(1, 2))
    quadrants = [region.mean(axis=(1, 2)) for band in np.array_split(tiles, 2, axis=1)
                 for region in np.array_split(band, 2, axis=2)]
    landmarks = tiles[:, :, :, -2:].max(axis=(1, 2))
    return np.concatenate([coverage, .35 * horizontal, .35 * vertical,
                           .15 * np.concatenate(quadrants, axis=1), .12 * landmarks], axis=1)


def tune_fill(logits, known, truth, exemplars):
    # Fit per-class offsets on the editable cells toward the exemplar's tile counts.
    # Bounded shifts preserve the spatial evidence supplied by the sketch and CNN.
    classes = logits.size(1)
    target = torch.nn.functional.one_hot(exemplars, classes + 2)[..., :classes].sum((1, 2))
    fixed = torch.nn.functional.one_hot(truth, classes + 2)[..., :classes] * known[..., None]
    wanted = (target - fixed.sum((1, 2))).clamp_min(0) + 1
    offsets = torch.zeros_like(logits[:, :, :1, :1])
    for _ in range(8):
        expected = ((logits + offsets).softmax(1) * (~known[:, None])).sum((2, 3)) + 1
        step = (wanted / expected).log()
        offsets = (offsets + .6 * (step - step.mean(1, keepdim=True))[:, :, None, None]).clamp(-2, 2)
    return torch.where(known, truth, (logits + offsets).argmax(1)).numpy()


def generate(checkpoint, first, request, count=64):
    saved = torch.load(checkpoint, map_location="cpu", weights_only=True)
    data = game("data", first, count)
    rows, kinds = data["rows"], data["kinds"]
    if kinds != saved["kinds"] or first < saved["train_worlds"]:
        raise ValueError("Checkpoint and candidate worlds are incompatible")
    model = TerrainNet(kinds).eval()
    model.load_state_dict(saved["weights"])
    hints, known, truth = sketches(rows, kinds, request["spacing"])
    likes = request["likes"]
    # A browser sends one ASCII digit per tile in row-major order.
    liked = np.stack([np.frombuffer(item["tiles"].encode("ascii"), dtype=np.uint8).astype(int) - ord("0")
                      for item in likes]).reshape(len(likes), *truth.shape[1:])
    features = descriptors(liked, len(kinds))
    def distances(grids):
        return np.abs(descriptors(grids, len(kinds))[:, None] - features).sum(axis=2)

    shifts = [0, 0, request["forest"], request["rock"], request["water"], request["water"]]
    with torch.no_grad():
        logits = model(hints) + torch.tensor(shifts).view(1, -1, 1, 1) * np.log(2)
        base = torch.where(known, truth, logits.argmax(1)).numpy()
        closest = distances(base).argmin(axis=1)
        tuned = tune_fill(logits, known, truth, torch.from_numpy(liked[closest]))
    variants = {"base": base, "tuned": tuned}
    scores = game("score", payload=[{"index": row["index"], "predictions": {
        name: grids[i].tolist() for name, grids in variants.items()}} for i, row in enumerate(rows)])

    used_tiles = {item["tiles"] for item in likes}
    used_seeds = {item["seed"] for item in likes}
    by_example = [[] for _ in likes]
    passing = set()
    for name, grids in variants.items():
        distances_to_likes = distances(grids)
        for i, grid in enumerate(grids):
            if not scores[i][name]["pass"] or not scores[i][name]["hasLand"]:
                continue
            passing.add(i)
            example = int(distances_to_likes[i].argmin())
            packed = (grid + ord("0")).astype(np.uint8).tobytes().decode("ascii")
            by_example[example].append((distances_to_likes[i, example], i, packed))

    # Take turns between styles so a collection of forest and coast examples
    # can surface both. Show each world and tile layout at most once.
    for group in by_example:
        group.sort(reverse=True)
    matches = []
    while len(matches) < 8:
        choices = []
        for f, group in enumerate(by_example):
            while group and (rows[group[-1][1]]["seed"] in used_seeds or group[-1][2] in used_tiles):
                group.pop()
            if group:
                choices.append((group[-1][0], f))
        if not choices:
            break
        for _, f in sorted(choices):
            _, i, tiles = by_example[f].pop()
            seed = rows[i]["seed"]
            if seed in used_seeds or tiles in used_tiles:
                continue
            matches.append({"seed": seed, "section": rows[i]["section"], "tiles": tiles, "likeSeed": likes[f]["seed"]})
            used_seeds.add(seed)
            used_tiles.add(tiles)
            if len(matches) == 8:
                break
    return {"matches": matches, "worlds": count, "passing": len(passing), "epochs": saved["epochs"],
            "width": truth.size(2), "height": truth.size(1)}


if __name__ == "__main__":
    torch.set_num_threads(4)
    print(json.dumps(generate(sys.argv[1], int(sys.argv[2]), json.load(sys.stdin))))
