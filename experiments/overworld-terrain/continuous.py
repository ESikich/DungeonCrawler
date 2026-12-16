"""Single-owner online trainer. Requests arrive as JSON lines from the dashboard."""
import base64
import io
import json
import queue
import random
import sqlite3
import sys
import threading
import time
import uuid
from pathlib import Path

import torch

from train import TerrainNet, game, sketches, terrain_loss


INITIAL_ELO = 1500
ELO_SCALE = 400
ELO_K = 32
# Stored terrain uses one digit per tile: 4 is inland water and 5 is ocean.
HAS_LAND_SQL = "trim(json_extract(card, '$.tiles'), '45') <> ''"


class Board:
    def __init__(self, directory, checkpoint):
        directory.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(directory / "board.sqlite")
        self.db.executescript("""
            PRAGMA locking_mode=EXCLUSIVE;
            BEGIN EXCLUSIVE;
            COMMIT;
            CREATE TABLE IF NOT EXISTS board (slot INTEGER PRIMARY KEY, card TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS picks (id INTEGER PRIMARY KEY, card_id TEXT UNIQUE, card TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS trainer (id INTEGER PRIMARY KEY, checkpoint BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS fresh_nn_results (
                id INTEGER PRIMARY KEY CHECK (id=1), wins INTEGER NOT NULL, rounds INTEGER NOT NULL);
            INSERT OR IGNORE INTO fresh_nn_results VALUES (1, 0, 0);
        """)
        record = self.db.execute("SELECT checkpoint FROM trainer WHERE id=1").fetchone()
        saved = torch.load(io.BytesIO(record[0]) if record else checkpoint, map_location="cpu", weights_only=True)
        if not saved.get("validated_training"):
            raise ValueError("This checkpoint predates terrain validation. Start with a fresh validated checkpoint.")
        pick_columns = {col[1] for col in self.db.execute("PRAGMA table_info(picks)")}
        if "weight" not in pick_columns:
            with self.db:
                self.db.execute("BEGIN")
                self.db.execute("ALTER TABLE picks ADD COLUMN weight INTEGER NOT NULL DEFAULT 1")
                self.db.execute("ALTER TABLE picks ADD COLUMN active INTEGER NOT NULL DEFAULT 1")
                self.db.execute("ALTER TABLE picks ADD COLUMN last_pick INTEGER NOT NULL DEFAULT 0")
                self.db.execute("UPDATE picks SET last_pick=id")
        if "elo" not in pick_columns:
            self.db.execute(f"ALTER TABLE picks ADD COLUMN elo REAL NOT NULL DEFAULT {INITIAL_ELO}")
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.kinds, self.epochs, self.train_worlds = saved["kinds"], saved["epochs"], saved["train_worlds"]
        self.training = saved.get("training", {})
        self.model = TerrainNet(self.kinds).to(self.device)
        self.model.load_state_dict(saved["weights"])
        self.optimizer = torch.optim.AdamW(self.model.parameters(), lr=0.00015)
        if record:
            self.optimizer.load_state_dict(saved["optimizer"])
        self.step = saved.get("step", 0)
        self.loss = saved.get("loss")
        self.paused = saved.get("paused", False)
        self.pick_counts = {"NN": 0, "Game": 0}
        self.pick_counts.update(self.db.execute(
            "SELECT json_extract(card, '$.source'), sum(weight) FROM picks GROUP BY 1"))
        self.pick_baseline = saved.get("pick_baseline", {}) if record else self.pick_counts.copy()
        self.checkpoint_step = self.step
        cards = self.cards()
        with self.db:
            if cards:
                self.fill_board(cards)
            else:
                self.deal()
                self.checkpoint()

    @property
    def count(self):
        return sum(self.pick_counts.values())

    def checkpoint(self):
        if self.step == 0 and self.checkpoint_step > 0:
            self.pick_baseline = self.pick_counts.copy()
        data = io.BytesIO()
        torch.save({"validated_training": True, "weights": self.model.state_dict(), "optimizer": self.optimizer.state_dict(),
                    "training": self.training, "epochs": self.epochs, "kinds": self.kinds,
                    "train_worlds": self.train_worlds, "step": self.step, "loss": self.loss,
                    "paused": self.paused, "pick_baseline": self.pick_baseline}, data)
        self.db.execute("INSERT OR REPLACE INTO trainer VALUES (1, ?)", (data.getvalue(),))
        self.checkpoint_step = self.step

    def cards(self):
        return [json.loads(row[0]) for row in self.db.execute("SELECT card FROM board ORDER BY slot")]

    def generate(self, sources):
        # Each card draws independently over inland and coastal sections. The
        # cave-enriched benchmark and the user's liked maps have no role in this draw.
        cards = [None] * len(sources)
        for _ in range(64):
            pending = [slot for slot, card in enumerate(cards) if card is None]
            if not pending:
                return cards
            locations = [{"index": random.randrange(max(4096, self.train_worlds), 2**32),
                          "section": {"x": random.randint(-32, 5), "y": random.randint(-32, 5)}}
                         for slot in pending]
            rows = game("board-data", payload=locations)["rows"]
            hints, known, truth = sketches(rows, self.kinds, self.training.get("spacing", 4))
            with torch.no_grad():
                logits = self.model(hints.to(self.device)).movedim(1, -1)
                probabilities = logits.flatten(0, 2).softmax(-1)
                sampled = torch.multinomial(probabilities, 1).reshape(truth.shape).cpu()
                predicted = torch.where(known, truth, sampled)
            for i, slot in enumerate(pending):
                if sources[slot] == "NN":
                    locations[i]["prediction"] = predicted[i].tolist()
            checked = game("constrain", payload=locations)
            for i, (slot, tiles) in enumerate(zip(pending, checked)):
                if tiles is None:
                    continue
                grid = torch.tensor(tiles)
                if not torch.equal(grid[known[i]], truth[i][known[i]]):
                    continue
                row = rows[i]
                cards[slot] = {"id": uuid.uuid4().hex, "seed": row["seed"], "section": row["section"],
                               "entrance": row["entrance"], "source": sources[slot], "step": self.step,
                               "tiles": "".join(map(str, grid.flatten().tolist()))}
        if any(card is None for card in cards):
            raise RuntimeError("Could not deal a valid map after 64 draws. Try again.")
        return cards

    def fill_board(self, cards, vacant=(), last_pick=None):
        # Preserve the other three cards on a normal pick. Also repair old deals on load.
        pool = {i: (source, elo) for i, source, elo in self.db.execute(
            f"SELECT id, json_extract(card, '$.source'), elo FROM picks WHERE active=1 AND {HAS_LAND_SQL}")}
        slots = set(vacant)
        for i, card in enumerate(cards):
            if not card or not card["tiles"].strip("45") or ("pickId" in card and card["pickId"] not in pool):
                slots.add(i)

        target = min(2, len(pool))
        kept = [i for i in range(4) if i not in slots]
        reviews = [i for i in kept if "pickId" in cards[i]]
        fresh = [i for i in kept if "pickId" not in cards[i]]
        if len(reviews) > target:
            slots.update(random.sample(reviews, len(reviews) - target))
        elif len(reviews) + len(slots) < target:
            slots.update(random.sample(fresh, target - len(reviews) - len(slots)))
        if not slots:
            return

        # If the favorite is needed to reach two reviews, show it in a different
        # position and put a fresh map under the pointer.
        move_favorite = last_pick is not None and len(pool) <= 2 and len(slots) == 1
        if move_favorite:
            slots.add(random.choice(fresh))

        kept = [card for i, card in enumerate(cards) if i not in slots]
        counts = {source: sum(c["source"] == source for c in kept) for source in ("NN", "Game")}
        saved_ids = {card["pickId"] for card in kept if "pickId" in card}
        for pick_id in saved_ids:
            del pool[pick_id]
        openings = list(slots)
        random.shuffle(openings)
        if move_favorite:
            openings.remove(vacant[0])
            openings.append(vacant[0])

        for slot in openings[:target - len(saved_ids)]:
            options = [i for i in pool if i != last_pick] or list(pool)
            # Leave room for two maps of each origin when the bin permits.
            options = [i for i in options if counts[pool[i][0]] < 2] or options
            weights = [2 ** ((pool[i][1] - INITIAL_ELO) / ELO_SCALE) for i in options]
            pick_id, = random.choices(options, weights=weights)
            source, elo = pool.pop(pick_id)
            packed, = self.db.execute("SELECT card FROM picks WHERE id=?", (pick_id,)).fetchone()
            cards[slot] = {**json.loads(packed), "id": uuid.uuid4().hex, "pickId": pick_id, "elo": elo}
            counts[source] += 1

        fresh_slots = openings[target - len(saved_ids):]
        if fresh_slots:
            sources = [source for source, count in counts.items() for _ in range(2 - count)]
            random.shuffle(sources)
            for slot, card in zip(fresh_slots, self.generate(sources[:len(fresh_slots)])):
                cards[slot] = card
        self.db.executemany("INSERT OR REPLACE INTO board VALUES (?, ?)",
                            [(slot, json.dumps(cards[slot])) for slot in openings])

    def deal(self):
        self.fill_board([None] * 4)

    def rate_pick(self, cards, winner_slot):
        winner = cards[winner_slot]
        initial = winner.get("elo", INITIAL_ELO)
        winner["elo"] = initial
        for slot, opponent in enumerate(cards):
            if slot == winner_slot:
                continue
            rating = opponent.get("elo", INITIAL_ELO)
            # Use pre-click ratings for all three results. One board has a total K of 32.
            upset = 1 / (1 + 10 ** ((initial - rating) / ELO_SCALE))
            change = ELO_K * upset / (len(cards) - 1)
            winner["elo"] += change
            opponent["elo"] = rating - change
            self.db.execute("UPDATE board SET card=? WHERE slot=?", (json.dumps(opponent), slot))
            if "pickId" in opponent:
                self.db.execute("UPDATE picks SET elo=? WHERE id=?", (opponent["elo"], opponent["pickId"]))

    def update_weights(self):
        active = self.db.execute("SELECT id, weight, elo FROM picks WHERE active=1").fetchall()
        if not active:
            return
        ids = [pick_id for pick_id, _, _ in active]
        weights = [weight * 2 ** ((elo - INITIAL_ELO) / ELO_SCALE) for _, weight, elo in active]
        rows = []
        for index in random.choices(ids, weights=weights, k=8):
            card = json.loads(self.db.execute("SELECT card FROM picks WHERE id=?", (index,)).fetchone()[0])
            tiles = [int(tile) for tile in card["tiles"]]
            rows.append({"entrance": card["entrance"], "terrain": [tiles[i:i+25] for i in range(0, len(tiles), 25)]})
        hints, known, truth = (t.to(self.device) for t in sketches(rows, self.kinds, self.training.get("spacing", 4)))
        self.optimizer.zero_grad()
        loss = terrain_loss(self.model(hints), hints, known, truth, self.kinds,
                            self.training.get("bridgeWeight", 5), self.training.get("waterPenalty", 4))
        loss.backward()
        self.optimizer.step()
        self.loss = float(loss.detach())
        self.step += 1
        if self.step % 12 == 0:
            with self.db:
                self.checkpoint()

    def handle(self, request):
        action = request.get("action", "state")
        def visible(cards):
            return [{key: card[key] for key in ("id", "seed", "section", "tiles")} for card in cards]

        if action == "samples":
            return {"cards": visible(self.generate(["NN"] * 4)), "step": self.step}
        if action == "play-model":
            layers = []
            for layer in self.model:
                if isinstance(layer, torch.nn.Conv2d):
                    weights = layer.weight.detach().cpu().numpy().astype("<f4", copy=False)
                    layers.append({"weights": base64.b64encode(weights.tobytes()).decode("ascii"),
                                   "bias": layer.bias.detach().cpu().tolist(), "inputs": layer.in_channels,
                                   "kernel": layer.kernel_size[0], "dilation": layer.dilation[0]})
            return {"step": self.step, "spacing": self.training.get("spacing", 4),
                    "kinds": self.kinds, "layers": layers}
        if action == "bin":
            maps = []
            for pick_id, weight, elo, packed in self.db.execute(
                    f"SELECT id, weight, elo, card FROM picks WHERE active=1 AND {HAS_LAND_SQL} "
                    "ORDER BY elo DESC, weight DESC, last_pick DESC, id"):
                card = json.loads(packed)
                maps.append({"id": pick_id, "weight": weight, "elo": elo, "seed": card["seed"],
                             "section": card["section"], "tiles": card["tiles"]})
            return {"maps": maps}
        cards = self.cards()
        picked_source = None
        with self.db:
            if action == "pick":
                if "ids" not in request:
                    raise ValueError("Reload the dashboard to rate the four maps on screen.")
                slot = next((i for i, card in enumerate(cards) if card["id"] == request.get("id")), None)
                if slot is not None and request["ids"] == [c["id"] for c in cards]:
                    card = cards[slot]
                    fresh_nn = [i for i, c in enumerate(cards) if c["source"] == "NN" and "pickId" not in c]
                    if fresh_nn:
                        self.db.execute("UPDATE fresh_nn_results SET wins=wins+?, rounds=rounds+1 WHERE id=1",
                                        (int(slot in fresh_nn),))
                    self.rate_pick(cards, slot)
                    if "pickId" in card:
                        pick_id = card["pickId"]
                        self.db.execute("UPDATE picks SET weight=weight+1, last_pick=?, elo=? WHERE id=?",
                                        (self.count + 1, card["elo"], card["pickId"]))
                    else:
                        cursor = self.db.execute("INSERT INTO picks(card_id,card,last_pick,elo) VALUES (?, ?, ?, ?)",
                                                 (card["id"], json.dumps(card), self.count + 1, card["elo"]))
                        pick_id = cursor.lastrowid
                    self.fill_board(cards, [slot], last_pick=pick_id)
                    picked_source = card["source"]
                # Repeating a request for a replaced card is a harmless refresh.
            elif action == "clear":
                if request.get("ids") == [card["id"] for card in cards]:
                    self.db.executemany("UPDATE picks SET active=0 WHERE id=?",
                                        [(card["pickId"],) for card in cards if "pickId" in card])
                    self.deal()
            elif action == "remove":
                pick_id = request.get("id")
                if type(pick_id) is not int or not 0 < pick_id < 2**63:
                    raise ValueError("Invalid training map ID")
                self.db.execute("UPDATE picks SET active=0 WHERE id=? AND active=1", (pick_id,))
                self.fill_board(cards)
            elif action in ("pause", "resume"):
                self.paused = action == "pause"
                self.checkpoint()
            elif action != "state":
                raise ValueError("Unknown board action")
        if picked_source is not None:
            self.pick_counts[picked_source] += 1
        current = self.cards()
        wins, rounds = self.db.execute("SELECT wins, rounds FROM fresh_nn_results WHERE id=1").fetchone()
        return {"cards": visible(current), "reviewCount": sum("pickId" in card for card in current),
                "freshNN": {"wins": wins, "rounds": rounds},
                "picks": self.count, "pickCounts": dict(self.pick_counts),
                "runPickCounts": {source: count - self.pick_baseline.get(source, 0)
                                  for source, count in self.pick_counts.items()},
                "pickRecorded": picked_source is not None,
                "binSize": self.db.execute("SELECT count(*) FROM picks WHERE active=1").fetchone()[0],
                "step": self.step, "loss": self.loss,
                "paused": self.paused, "baseEpochs": self.epochs, "device": self.device}


def main():
    torch.set_num_threads(2)
    board = Board(Path(sys.argv[1]), sys.argv[2])
    inbox = queue.Queue()

    def read():
        for line in sys.stdin:
            inbox.put(json.loads(line))
        inbox.put(None)

    threading.Thread(target=read, daemon=True).start()
    next_step = time.monotonic()
    try:
        while True:
            if not board.paused and time.monotonic() >= next_step:
                board.update_weights()
                next_step = time.monotonic() + 1
            try:
                request = inbox.get(timeout=None if board.paused else max(0, next_step - time.monotonic()))
            except queue.Empty:
                continue
            if request is None:
                break
            try:
                response = {"state": board.handle(request)}
            except (ValueError, RuntimeError, sqlite3.Error) as error:
                response = {"error": str(error)}
            print(json.dumps({"seq": request["seq"], **response}), flush=True)
    finally:
        with board.db:
            board.checkpoint()
        board.db.close()


if __name__ == "__main__":
    main()
