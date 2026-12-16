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
from torch.nn import functional as F

from train import TerrainNet, game, sketches, terrain_loss
from styles import terrain_style


INITIAL_ELO = 1500
ELO_SCALE = 400
ELO_K = 32
# Stored terrain uses one digit per tile: 4 is inland water and 5 is ocean.
HAS_LAND_SQL = "trim(json_extract(card, '$.tiles'), '45') <> ''"


def landmarks(card):
    return ("7" in card["tiles"], bool(card.get("cottage")))


def anchor_mask(known):
    """One random parity on each axis gives a quarter-density first pass per map."""
    batch, h, w = known.shape
    phase = torch.randint(2, (2, batch, 1, 1), device=known.device)
    x = torch.arange(w, device=known.device)
    y = torch.arange(h, device=known.device)[:, None]
    return ~known & (x % 2 == phase[0]) & (y % 2 == phase[1])


def add_anchors(hints, anchors, tiles):
    placed = F.one_hot(tiles, hints.size(1)).movedim(-1, 1)
    return torch.where(anchors[:, None], placed.to(hints.dtype), hints)


def spatial_sample(logits):
    """Gumbel-max sampling with spatially correlated draws for each terrain class."""
    batch, classes, h, w = logits.shape
    white = logits.new_empty(batch * classes, 1, h + 2, w + 2).normal_()
    # Unit-variance, overlapping 3x3 Gaussian samples keep neighbouring choices related.
    v = logits.new_tensor([1., 2., 1.])
    z = F.conv2d(white, (v[:, None] * v / 6)[None, None]).reshape_as(logits)
    # Approximate the normal CDF with a logistic, then transform it to Gumbel noise.
    noise = -torch.log(F.softplus(-(1.5976 * z + .07056 * z**3)))
    return (logits + noise).argmax(1)


def draw_terrain(model, hints, known, truth):
    logits = model(hints)
    if not getattr(model, "layout_context", False):
        probabilities = logits.movedim(1, -1).flatten(0, 2).softmax(-1)
        sample = torch.multinomial(probabilities, 1).reshape(truth.shape)
        return torch.where(known, truth, sample)
    anchors = anchor_mask(known)
    first = spatial_sample(logits)
    rest = spatial_sample(model(add_anchors(hints, anchors, first)))
    return torch.where(known, truth, torch.where(anchors, first, rest))


def shoreline_loss(logits, known, truth, kinds):
    """Match water coverage around banks at two scales, including water under a bridge."""
    water, ocean, bridge = (kinds.index(k) for k in ("water", "ocean", "bridge"))
    target = ((truth == water) | (truth == ocean) | (truth == bridge)).float()
    probs = logits.softmax(1)
    predicted = torch.where(known, target, probs[:, water] + probs[:, ocean])
    loss = logits.new_zeros(())
    for width in (3, 7):
        actual = F.avg_pool2d(target[:, None], width, stride=1)
        estimate = F.avg_pool2d(predicted[:, None], width, stride=1)
        banks = (actual > 0) & (actual < 1)
        loss += ((actual - estimate).abs() * banks).sum() / banks.sum().clamp_min(1)
    return loss / 2


class Board:
    def __init__(self, directory, checkpoint):
        directory.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(directory / "board.sqlite")
        self.db.create_function("terrain_style", 1, terrain_style, deterministic=True)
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
            CREATE TABLE IF NOT EXISTS duels (
                id INTEGER PRIMARY KEY, step INTEGER NOT NULL, weights BLOB, pair TEXT,
                nn_wins INTEGER NOT NULL DEFAULT 0, votes INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS style_focus (id INTEGER PRIMARY KEY CHECK(id=1), style TEXT NOT NULL);
            INSERT OR IGNORE INTO style_focus VALUES (1, 'any');
        """)
        if "style" not in {c[1] for c in self.db.execute("PRAGMA table_info(duels)")}:
            self.db.execute("ALTER TABLE duels ADD COLUMN style TEXT NOT NULL DEFAULT 'any'")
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
        self.model.layout_context = saved.get("layout_context", False)
        self.optimizer = torch.optim.AdamW(self.model.parameters(), lr=0.00015)
        if record:
            self.optimizer.load_state_dict(saved["optimizer"])
        self.step = saved.get("step", 0)
        self.loss = saved.get("loss")
        self.loss_style = saved.get("loss_style", "any")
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
                    "train_worlds": self.train_worlds, "step": self.step, "loss": self.loss, "loss_style": self.loss_style,
                    "paused": self.paused, "pick_baseline": self.pick_baseline,
                    "layout_context": self.model.layout_context}, data)
        self.db.execute("INSERT OR REPLACE INTO trainer VALUES (1, ?)", (data.getvalue(),))
        self.checkpoint_step = self.step

    def cards(self):
        return [json.loads(row[0]) for row in self.db.execute("SELECT card FROM board ORDER BY slot")]

    @property
    def style(self):
        return self.db.execute("SELECT style FROM style_focus WHERE id=1").fetchone()[0]

    def generate(self, sources, model=None, required=None, matched=False):
        # Each card draws independently over inland and coastal sections. The
        # cave-enriched benchmark and the user's liked maps have no role in this draw.
        cards = [None] * len(sources)
        style = self.style
        first_index = max(4096, self.train_worlds)
        for _ in range(64):
            pending = [slot for slot, card in enumerate(cards) if card is None]
            if not pending:
                return cards
            if style != "any":
                pending = pending * (4 if style == "pond" else 2)
            locations = []
            for slot in pending:
                x, y = random.randint(-32, 5), random.randint(-32, 5)
                if style == "coast":
                    # Sample along either ocean front; the final grid must still have a shoreline.
                    if random.randrange(2):
                        x = random.randint(3, 4)
                    else:
                        y = random.randint(3, 5)
                locations.append({"index": random.randrange(first_index, 2**32), "section": {"x": x, "y": y}})
            if required is not None:
                for location in locations:
                    location.update(dungeon=required[0], minIndex=first_index, keepSection=style == "coast")
            rows = game("board-data", payload=locations)["rows"]
            if style != "any":
                qualified = [(slot, row) for slot, row in zip(pending, rows)
                             if terrain_style("".join(str(t) for line in row["terrain"] for t in line)) == style]
                if not qualified:
                    continue
                pending, rows = zip(*qualified)
            net = self.model if model is None else model
            hints, known, truth = sketches(rows, self.kinds, self.training.get("spacing", 4),
                                          bridge_banks=net.layout_context)
            with torch.no_grad():
                predicted = draw_terrain(net, hints.to(self.device), known.to(self.device), truth.to(self.device)).cpu()
            locations = [{"index": row["index"], "section": row["section"]} for row in rows]
            for i, slot in enumerate(pending):
                if required is not None:
                    locations[i]["cottage"] = required[1]
                if sources[slot] == "NN":
                    locations[i]["prediction"] = predicted[i].tolist()
            checked = game("board-constrain", payload=locations)
            for i, (slot, result) in enumerate(zip(pending, checked)):
                if result is None or cards[slot] is not None:
                    continue
                grid = torch.tensor(result["tiles"])
                if not torch.equal(grid[known[i]], truth[i][known[i]]):
                    continue
                row = rows[i]
                card = {"id": uuid.uuid4().hex, "seed": row["seed"], "section": row["section"],
                        "entrance": row["entrance"], "source": sources[slot], "step": self.step,
                        "tiles": "".join(map(str, grid.flatten().tolist()))}
                if result["cottage"]:
                    card["cottage"] = result["cottage"]
                if style != "any" and terrain_style(card["tiles"]) != style:
                    continue
                if matched and required is None:
                    required = landmarks(card)
                if required is None or landmarks(card) == required:
                    cards[slot] = card
        if any(card is None for card in cards):
            raise RuntimeError(f"Could not find a valid {style} comparison with the requested landmarks. Try another deal.")
        return cards

    def fill_board(self, cards, vacant=(), last_pick=None):
        # Preserve the other three cards on a normal pick. Also repair old deals on load.
        slots = set(vacant)
        style = self.style
        slots.update(i for i, c in enumerate(cards) if c and style != "any" and terrain_style(c["tiles"]) != style)
        anchor = None
        kept = [c for i, c in enumerate(cards) if i not in slots and c and c["tiles"].strip("45")]
        if kept:
            # An older mixed board keeps as many cards as possible when it is first opened.
            groups = [landmarks(c) for c in kept]
            required = max(groups, key=groups.count)
        else:
            # A fresh random section determines the landmarks for this deal.
            anchor = self.generate([random.choice(["Game", "NN"])])[0]
            required = landmarks(anchor)
        pool = {i: (source, elo) for i, source, elo in self.db.execute(
            f"""SELECT id, json_extract(card, '$.source'), elo FROM picks WHERE active=1 AND {HAS_LAND_SQL}
                AND (instr(json_extract(card,'$.tiles'),'7')>0)=?
                AND (coalesce(json_type(card,'$.cottage'),'')='object')=?
                AND (?='any' OR terrain_style(json_extract(card,'$.tiles'))=?)""",
            (*required, style, style))}
        for i, card in enumerate(cards):
            if (not card or not card["tiles"].strip("45") or landmarks(card) != required
                    or ("pickId" in card and card["pickId"] not in pool)):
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
            sources = sources[:len(fresh_slots)]
            if anchor and anchor["source"] in sources:
                i = sources.index(anchor["source"])
                cards[fresh_slots.pop(i)] = anchor
                sources.pop(i)
            for slot, card in zip(fresh_slots, self.generate(sources, required=required)):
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
        style = self.style
        active = self.db.execute("""SELECT id, weight, elo FROM picks WHERE active=1
            AND (?='any' OR terrain_style(json_extract(card,'$.tiles'))=?)""", (style, style)).fetchall()
        if not active:
            return
        ids = [pick_id for pick_id, _, _ in active]
        weights = [weight * 2 ** ((elo - INITIAL_ELO) / ELO_SCALE) for _, weight, elo in active]
        rows = []
        for index in random.choices(ids, weights=weights, k=8):
            card = json.loads(self.db.execute("SELECT card FROM picks WHERE id=?", (index,)).fetchone()[0])
            tiles = [int(tile) for tile in card["tiles"]]
            rows.append({"entrance": card["entrance"], "terrain": [tiles[i:i+25] for i in range(0, len(tiles), 25)]})
        hints, known, truth = (t.to(self.device) for t in sketches(
            rows, self.kinds, self.training.get("spacing", 4), bridge_banks=True))
        # Half the batch learns the first pass; half learns to extend already placed terrain.
        anchors = anchor_mask(known)
        anchors[:len(rows) // 2] = False
        hints = add_anchors(hints, anchors, truth)
        known = known | anchors
        self.optimizer.zero_grad()
        logits = self.model(hints)
        loss = terrain_loss(logits, hints, known, truth, self.kinds,
                            self.training.get("bridgeWeight", 5), self.training.get("waterPenalty", 4))
        loss = loss + shoreline_loss(logits, known, truth, self.kinds)
        loss.backward()
        self.optimizer.step()
        self.model.layout_context = True
        self.loss = float(loss.detach())
        self.loss_style = style
        self.step += 1
        if self.step % 12 == 0:
            with self.db:
                self.checkpoint()

    def duel(self, request):
        # Keep one frozen checkpoint for the active comparison. Older tallies stay small.
        with self.db:
            style = self.style
            row = self.db.execute("SELECT id, step, pair FROM duels WHERE style=? ORDER BY id DESC LIMIT 1", (style,)).fetchone()
            if row is None or (request.get("latest") == row[0] and row[1] != self.step):
                buf = io.BytesIO()
                torch.save({"weights": self.model.state_dict(), "layout_context": self.model.layout_context}, buf)
                self.db.execute("UPDATE duels SET weights=NULL, pair=NULL WHERE style=? AND weights IS NOT NULL", (style,))
                run = self.db.execute("INSERT INTO duels(step,weights,style) VALUES (?,?,?)",
                                      (self.step, buf.getvalue(), style)).lastrowid
                step, pair = self.step, None
            else:
                run, step, packed = row
                pair = json.loads(packed)
            choice = request.get("choice")
            if pair and landmarks(pair[0]) != landmarks(pair[1]):
                pair = None
            winner = next((c for c in pair or [] if c["id"] == choice), None)
            if winner:
                self.db.execute("UPDATE duels SET nn_wins=nn_wins+?, votes=votes+1 WHERE id=?",
                                (int(winner["source"] == "NN"), run))
            if pair is None or winner:
                weights, = self.db.execute("SELECT weights FROM duels WHERE id=?", (run,)).fetchone()
                net = TerrainNet(self.kinds).to(self.device)
                snapshot = torch.load(io.BytesIO(weights), map_location=self.device, weights_only=True)
                net.load_state_dict(snapshot.get("weights", snapshot))
                net.layout_context = snapshot.get("layout_context", False)
                sources = ["NN", "Game"]
                random.shuffle(sources)
                pair = self.generate(sources, model=net.eval(), matched=True)
                random.shuffle(pair)
                for card in pair:
                    card["step"] = step
                self.db.execute("UPDATE duels SET pair=? WHERE id=?", (json.dumps(pair), run))
            wins, votes = self.db.execute("SELECT nn_wins,votes FROM duels WHERE id=?", (run,)).fetchone()
            previous = self.db.execute("SELECT step,nn_wins,votes FROM duels WHERE id<? AND votes>0 AND style=? "
                                       "ORDER BY id DESC LIMIT 1", (run, style)).fetchone()
            return {"run": run, "style": style, "step": step, "wins": wins, "votes": votes, "recorded": bool(winner),
                    "previous": dict(zip(("step", "wins", "votes"), previous)) if previous else None,
                    "cards": self.visible(pair)}

    @staticmethod
    def visible(cards):
        return [{key: card[key] for key in ("id", "seed", "section", "tiles", "cottage") if key in card}
                for card in cards]

    def handle(self, request):
        action = request.get("action", "state")
        if action == "duel":
            return self.duel(request)
        if action == "samples":
            return {"cards": self.visible(self.generate(["NN"] * 4)), "step": self.step}
        if action == "play-model":
            layers = []
            for layer in self.model:
                if isinstance(layer, torch.nn.Conv2d):
                    weights = layer.weight.detach().cpu().numpy().astype("<f4", copy=False)
                    layers.append({"weights": base64.b64encode(weights.tobytes()).decode("ascii"),
                                   "bias": layer.bias.detach().cpu().tolist(), "inputs": layer.in_channels,
                                   "kernel": layer.kernel_size[0], "dilation": layer.dilation[0]})
            return {"step": self.step, "spacing": self.training.get("spacing", 4),
                    "kinds": self.kinds, "layoutContext": self.model.layout_context, "layers": layers}
        if action == "bin":
            maps = []
            for pick_id, weight, elo, packed in self.db.execute(
                    f"SELECT id, weight, elo, card FROM picks WHERE active=1 AND {HAS_LAND_SQL} "
                    "ORDER BY elo DESC, weight DESC, last_pick DESC, id"):
                card = json.loads(packed)
                maps.append({"id": pick_id, "weight": weight, "elo": elo, "seed": card["seed"], "style": terrain_style(card["tiles"]),
                             "section": card["section"], "tiles": card["tiles"]})
                if card.get("cottage"):
                    maps[-1]["cottage"] = card["cottage"]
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
            elif action == "style":
                style = request.get("style")
                if style not in ("any", "plains", "pond", "coast"):
                    raise ValueError("Unknown terrain style.")
                if self.style != style and request.get("ids") == [card["id"] for card in cards]:
                    self.db.execute("UPDATE style_focus SET style=? WHERE id=1", (style,))
                    self.deal()
            elif action in ("clear", "deal"):
                if request.get("ids") == [card["id"] for card in cards]:
                    if action == "clear":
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
        style = self.style
        eligible, total = self.db.execute("""SELECT count(CASE WHEN ?='any' OR terrain_style(json_extract(card,'$.tiles'))=? THEN 1 END),
                                             count(*) FROM picks WHERE active=1""", (style, style)).fetchone()
        return {"cards": self.visible(current), "style": style, "styleSize": eligible,
                "reviewCount": sum("pickId" in card for card in current),
                "freshNN": {"wins": wins, "rounds": rounds},
                "picks": self.count, "pickCounts": dict(self.pick_counts),
                "runPickCounts": {source: count - self.pick_baseline.get(source, 0)
                                  for source, count in self.pick_counts.items()},
                "pickRecorded": picked_source is not None,
                "binSize": total,
                "step": self.step, "loss": self.loss if self.loss_style == style else None,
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
