import json
import random
import subprocess
import tempfile
import unittest
from itertools import count
from pathlib import Path
from unittest.mock import patch

import torch
from continuous import Board, draw_terrain, landmarks, shoreline_loss, spatial_sample
from train import CHECKPOINT, sketches
from styles import terrain_style


def fixture_style(style):
    grid = [list("0" * 25) for _ in range(17)]
    for y in range(17):
        grid[y][:4] = "2222"
        if style == "coast":
            grid[y][:8] = "5" * 8
        if style == "pond" and 5 <= y < 10:
            grid[y][8:13] = "44444"
    return "".join("".join(row) for row in grid)


class BoardMixTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.seeds = count()
        generator = patch.object(Board, "generate", side_effect=self.generate)
        generator.start()
        self.addCleanup(generator.stop)
        self.board = Board(self.directory, CHECKPOINT)
        self.addCleanup(lambda: self.board.db.close())

    def generate(self, sources, model=None, required=None, matched=False):
        maps = []
        for source in sources:
            seed = next(self.seeds)
            maps.append({"id": str(seed), "source": source, "seed": seed, "section": {"x": 0, "y": 0},
                         "tiles": "0" * 425, "entrance": None})
            if required and required[0]:
                x = 2 + seed % 16
                maps[-1].update(tiles="0" * (125 + x) + "7" + "0" * (299 - x), entrance={"x": x, "y": 5})
            if required and required[1]:
                maps[-1]["cottage"] = {"left": 2 + seed % 4, "top": 9}
        return maps

    def check_mix(self, expected):
        cards = self.board.cards()
        state = self.board.handle({})
        self.assertEqual(len({c["seed"] for c in cards}), 4)
        self.assertEqual(sum("pickId" in c for c in cards), expected)
        self.assertEqual(state["reviewCount"], expected)
        for card in state["cards"]:
            self.assertEqual(set(card), {"id", "seed", "section", "tiles"})
        return cards

    def pick(self, card):
        ids = [c["id"] for c in self.board.cards()]
        response = self.board.handle({"action": "pick", "id": card["id"], "ids": ids})
        self.assertTrue(response["pickRecorded"])
        self.assertNotEqual(response["cards"][ids.index(card["id"])]["seed"], card["seed"])

    def test_picks_clear_and_remove(self):
        cards = self.check_mix(0)
        for size in range(1, 5):
            self.pick(next(c for c in cards if "pickId" not in c))
            cards = self.check_mix(min(2, size))
        for _ in range(5):
            selected = next(c for c in cards if "pickId" in c)
            self.pick(selected)
            updated = self.check_mix(2)
            self.assertNotIn(selected["pickId"], [c.get("pickId") for c in updated])
            self.assertEqual(len({c["id"] for c in cards} & {c["id"] for c in updated}), 3)
            cards = updated
        cleared = {c["pickId"] for c in cards if "pickId" in c}
        self.board.handle({"action": "clear", "ids": [c["id"] for c in cards]})
        cards = self.check_mix(2)
        self.assertTrue(cleared.isdisjoint(c.get("pickId") for c in cards))
        for size in [1, 0]:
            self.board.handle({"action": "remove", "id": next(c["pickId"] for c in cards if "pickId" in c)})
            cards = self.check_mix(size)

    def test_blind_duels_use_one_checkpoint_and_count_each_vote_once(self):
        original = self.board.cards()
        def duel(**args):
            return self.board.handle({"action": "duel", **args})
        first = duel()
        generate = self.board.generate
        self.assertCountEqual(generate.call_args.args[0], ["NN", "Game"])
        self.assertTrue(generate.call_args.kwargs["matched"])
        snapshot = next(generate.call_args.kwargs["model"].parameters()).detach().clone()
        self.assertTrue(all(set(c) == {"id", "seed", "section", "tiles"} for c in first["cards"]))
        with torch.no_grad():
            next(self.board.model.parameters()).add_(1)
        self.board.step += 1
        raw, = self.board.db.execute("SELECT pair FROM duels").fetchone()
        nn = next(c["id"] for c in json.loads(raw) if c["source"] == "NN")
        scored = duel(choice=nn)
        self.assertEqual((scored["wins"], scored["votes"], scored["step"]), (1, 1, first["step"]))
        self.assertTrue(torch.equal(snapshot, next(generate.call_args.kwargs["model"].parameters())))
        self.assertTrue(set(c["id"] for c in first["cards"]).isdisjoint(c["id"] for c in scored["cards"]))
        retry = duel(choice=nn)
        self.assertFalse(retry["recorded"])
        self.assertEqual(retry["cards"], scored["cards"])
        self.assertEqual(retry["votes"], 1)
        self.assertEqual(self.board.cards(), original)
        self.assertEqual(self.board.count, 0)
        self.assertEqual(self.board.db.execute("SELECT count(*) FROM picks").fetchone()[0], 0)
        latest = duel(latest=first["run"])
        self.assertEqual((latest["wins"], latest["votes"], latest["step"]), (0, 0, self.board.step))
        self.assertTrue(torch.equal(next(self.board.model.parameters()), next(generate.call_args.kwargs["model"].parameters())))
        self.board.db.close()
        self.board = Board(self.directory, CHECKPOINT)
        self.assertEqual(duel()["cards"], latest["cards"])
        self.assertEqual(self.board.db.execute("SELECT nn_wins,votes FROM duels WHERE id=?", (first["run"],)).fetchone(), (1, 1))

    def test_old_deal_and_elo_draw(self):
        with self.board.db:
            for card, elo in zip(self.generate(["Game"] * 3), [1500, 1900, 1500]):
                self.board.db.execute("INSERT INTO picks(card_id,card,elo) VALUES (?,?,?)",
                                      (card["id"], json.dumps(card), elo))
        self.board.db.close()
        with patch("random.choices", wraps=random.choices) as sampler:
            self.board = Board(self.directory, CHECKPOINT)
        self.check_mix(2)
        first = sampler.call_args_list[0]
        self.assertEqual(dict(zip(first.args[0], first.kwargs["weights"])), {1: 1, 2: 2, 3: 1})
        with self.board.db:
            self.board.deal()
        cards = self.check_mix(2)
        self.assertEqual(sorted(c["source"] for c in cards), ["Game", "Game", "NN", "NN"])
        self.board.db.close()
        self.board = Board(self.directory, CHECKPOINT)
        self.assertEqual(self.check_mix(2), cards)

    def test_matching_landmarks_on_repair_replacements_and_duels(self):
        # Three cottages and one plain map on a legacy board. Its saved picks
        # include dungeon-only and plain maps, and just one matching cottage.
        home = (True, True)
        cards = self.generate(["Game", "NN", "NN"], required=home) + self.generate(["Game"])
        with self.board.db:
            self.board.db.executemany("UPDATE board SET card=? WHERE slot=?",
                                      [(json.dumps(c), i) for i, c in enumerate(cards)])
            for group in (home, (True, False), (False, False)):
                c, = self.generate(["Game"], required=group)
                self.board.db.execute("INSERT INTO picks(card_id,card) VALUES (?,?)", (c["id"], json.dumps(c)))
        self.board.db.close()
        self.board = Board(self.directory, CHECKPOINT)
        current = self.board.cards()
        self.assertEqual({landmarks(c) for c in current}, {home})
        self.assertGreater(len({c["cottage"]["left"] for c in current}), 1)
        self.assertEqual(self.board.handle({})["reviewCount"], 1)
        for _ in range(3):
            self.pick(next(c for c in self.board.cards() if "pickId" not in c))
            self.assertEqual({landmarks(c) for c in self.board.cards()}, {home})
        before = self.board.handle({})
        after = self.board.handle({"action": "deal", "ids": [c["id"] for c in before["cards"]]})
        self.assertEqual((after["binSize"], after["picks"]), (before["binSize"], before["picks"]))
        self.assertEqual({landmarks(c) for c in after["cards"]}, {(False, False)})
        duel = self.board.duel({})
        old = [cards[0], cards[-1]]
        with self.board.db:
            self.board.db.execute("UPDATE duels SET pair=? WHERE id=?", (json.dumps(old), duel["run"]))
        fixed = self.board.duel({"choice": old[0]["id"]})
        self.assertEqual(fixed["votes"], 0)
        self.assertEqual(len({landmarks(c) for c in fixed["cards"]}), 1)

    def test_training_uses_only_weighted_active_picks(self):
        start = self.board.step
        self.board.update_weights()
        self.assertEqual(self.board.step, start)
        cards = self.generate(["Game", "NN", "Game"])
        with self.board.db:
            for i, card in enumerate(cards, 1):
                card["tiles"] = str(i) * 425
                self.board.db.execute("INSERT INTO picks(card_id,card,weight,elo,active,last_pick) VALUES (?,?,?,?,?,?)",
                                      (card["id"], json.dumps(card), i, 1900 if i == 1 else 1500, i != 2, i))
        with patch("continuous.game", side_effect=AssertionError("Unexpected generator training data")), \
                patch("random.choices", return_value=[1] * 8) as draw, \
                patch("continuous.sketches", wraps=sketches) as inputs:
            self.board.update_weights()
        ids, = draw.call_args.args
        self.assertEqual(dict(zip(ids, draw.call_args.kwargs["weights"])), {1: 2, 3: 3})
        self.assertEqual(draw.call_args.kwargs["k"], 8)
        rows = inputs.call_args.args[0]
        self.assertEqual(len(rows), 8)
        self.assertTrue(all(tile == 1 for r in rows for row in r["terrain"] for tile in row))
        self.assertEqual(self.board.step, start + 1)
        self.assertTrue(self.board.handle({"action": "play-model"})["layoutContext"])

    def test_styles_exclude_ambiguous_shapes(self):
        for style in ("plains", "pond", "coast"):
            self.assertEqual(terrain_style(fixture_style(style)), style)
            self.assertEqual(terrain_style(fixture_style(style)[::-1]), style)
        for tiles in ("5" * 425, "0" * 425, "5" * 410 + "0" * 15,
                      ("0" * 10 + "4" * 4 + "0" * 11) * 17,
                      "0" * 100 + "4" * 22 + "0" * 303):
            self.assertEqual(terrain_style(tiles), "other")

    def test_style_focus_training_and_votes(self):
        def generate(sources, **kwargs):
            cards = self.generate(sources, **kwargs)
            for c in cards:
                c["tiles"] = fixture_style(self.board.style)
            return cards
        self.board.generate.side_effect = generate
        def choose(style):
            return self.board.handle({"action": "style", "style": style,
                                      "ids": [c["id"] for c in self.board.cards()]})
        self.assertEqual(choose("pond")["styleSize"], 0)
        self.pick(self.board.cards()[0])
        pond = self.board.duel({})
        self.board.duel({"choice": pond["cards"][0]["id"]})
        old = self.board.cards()
        self.assertEqual(choose("coast")["reviewCount"], 0)
        self.assertEqual(self.board.duel({})["votes"], 0)
        stale = self.board.handle({"action": "pick", "id": old[0]["id"], "ids": [c["id"] for c in old]})
        self.assertFalse(stale["pickRecorded"])
        step = self.board.step
        self.board.update_weights()
        self.assertEqual(self.board.step, step)
        self.pick(self.board.cards()[0])
        with patch("continuous.sketches", wraps=sketches) as batch:
            self.board.update_weights()
        self.assertEqual({terrain_style("".join(str(t) for row in m["terrain"] for t in row))
                          for m in batch.call_args.args[0]}, {"coast"})
        back = choose("pond")
        self.assertEqual((back["binSize"], back["styleSize"], back["reviewCount"]), (2, 1, 1))
        self.assertEqual(self.board.duel({})["votes"], 1)
        self.board.db.close()
        self.board = Board(self.directory, CHECKPOINT)
        self.assertEqual(self.board.style, "pond")
        self.assertEqual({terrain_style(c["tiles"]) for c in self.board.cards()}, {"pond"})

    def test_second_pass_conditions_on_first_and_keeps_the_sketch(self):
        row = {"terrain": [[0] * 25 for _ in range(17)], "entrance": None}
        row["terrain"][8][12] = self.board.kinds.index("bridge")
        hints, known, truth = sketches([row], self.board.kinds, 4)
        observed = []
        def fixed_logits(inputs):
            observed.append(inputs.clone())
            logits = torch.full((1, 6, 17, 25), -1000.)
            logits[:, len(observed)] = 0.
            return logits
        fixed_logits.layout_context = True
        final = draw_terrain(fixed_logits, hints, known, truth)
        first = observed[1][:, 1].bool()
        self.assertTrue(first.any() and not (first & known).any())
        self.assertTrue(torch.equal(observed[0], hints))
        self.assertTrue(torch.equal(final[known], truth[known]))
        self.assertTrue((final[first] == 1).all() and (final[~(known | first)] == 2).all())
        fixed_logits.layout_context = False
        observed.clear()
        draw_terrain(fixed_logits, hints, known, truth)
        self.assertEqual(len(observed), 1)

    def test_shoreline_loss_recognizes_a_peninsula_at_equal_water_coverage(self):
        kinds = self.board.kinds
        truth = torch.zeros((1, 17, 25), dtype=torch.long)
        truth[:, :, :12] = kinds.index("water")
        truth[:, 7:10, 6:12] = kinds.index("grass")
        shifted = truth.roll(5, dims=1)
        known = torch.zeros_like(truth, dtype=torch.bool)
        def score(grid):
            logits = torch.nn.functional.one_hot(grid, 6).movedim(-1, 1).float() * 20
            return shoreline_loss(logits, known, truth, kinds).item()
        self.assertLess(score(truth), 0.001)
        self.assertGreater(score(shifted), score(truth) + 0.1)

    def test_local_variation_and_bridge_approaches(self):
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(41)
            drawn = spatial_sample(torch.zeros(32, 6, 17, 25))
        # Equal logits still draw all six materials while neighbours share more
        # of their terrain than distant cells do.
        adjacent = (drawn[:, :, 1:] == drawn[:, :, :-1]).float().mean()
        distant = (drawn[:, :, 7:] == drawn[:, :, :-7]).float().mean()
        self.assertEqual(len(drawn.unique()), 6)
        self.assertGreater((adjacent - distant).item(), .15)
        row = {"terrain": [[0] * 25 for _ in range(17)], "entrance": None}
        row["terrain"][8][12] = self.board.kinds.index("bridge")
        _, original, _ = sketches([row], self.board.kinds, 4)
        _, pinned, _ = sketches([row], self.board.kinds, 4, bridge_banks=True)
        self.assertEqual(set(map(tuple, (pinned & ~original)[0].nonzero().tolist())),
                         {(7, 12), (9, 12), (8, 11), (8, 13)})

    def test_fresh_nn_wins_count_only_votes_with_a_fresh_nn(self):
        cards = self.board.cards()
        ids = [c["id"] for c in cards]
        nn = next(c for c in cards if c["source"] == "NN")
        vote = {"action": "pick", "id": nn["id"], "ids": ids}
        self.assertEqual(self.board.handle(vote)["freshNN"], {"wins": 1, "rounds": 1})
        self.assertEqual(self.board.handle(vote)["freshNN"], {"wins": 1, "rounds": 1})
        for source, rounds in [("Game", 1), ("NN", 2)]:
            with self.board.db:
                self.board.db.execute("UPDATE board SET card=json_set(card,'$.source',?) "
                                      "WHERE json_extract(card,'$.pickId') IS NULL", (source,))
            returning = next(c for c in self.board.cards() if "pickId" in c)
            self.pick(returning)
            self.assertEqual(self.board.handle({})["freshNN"], {"wins": 1, "rounds": rounds})
        self.board.db.close()
        self.board = Board(self.directory, CHECKPOINT)
        self.assertEqual(self.board.handle({})["freshNN"], {"wins": 1, "rounds": 2})

    def test_pick_tally_since_training_reset(self):
        self.pick(next(c for c in self.board.cards() if c["source"] == "NN"))
        self.board.update_weights()
        with self.board.db:
            self.board.checkpoint()
            self.board.step = 0
            self.board.checkpoint()
        self.assertEqual(self.board.handle({})["runPickCounts"], {"NN": 0, "Game": 0})
        self.pick(next(c for c in self.board.cards() if c["source"] == "Game"))
        self.board.handle({"action": "pause"})
        self.board.db.close()
        self.board = Board(self.directory, CHECKPOINT)
        state = self.board.handle({})
        self.assertEqual(state["runPickCounts"], {"NN": 0, "Game": 1})
        self.assertEqual(state["pickCounts"], {"NN": 1, "Game": 1})
        self.assertEqual(state["binSize"], 2)

    def test_play_model_uses_live_weights_and_matches_pytorch(self):
        with torch.no_grad():
            self.board.model[-1].bias[0] += 1
            inputs = torch.rand(1, len(self.board.kinds), 17, 25)
            expected = self.board.model(inputs.to(self.board.device)).cpu().flatten()
        state = self.board.handle({})
        snapshot = self.board.handle({"action": "play-model"})
        self.assertEqual(self.board.handle({}), state)
        script = """
            const {terrainLogits} = require('./play-model');
            const {model,input} = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            for (const layer of model.layers) {
                const bytes = Uint8Array.from(Buffer.from(layer.weights,'base64'));
                layer.weights = new Float32Array(bytes.buffer);
            }
            const scores = terrainLogits(Float32Array.from(input), model.layers, 25, 17);
            process.stdout.write(JSON.stringify(Array.from(scores)));
        """
        actual = subprocess.check_output(["node", "-e", script], cwd=Path(__file__).resolve().parent,
                                         input=json.dumps({"model": snapshot, "input": inputs.flatten().tolist()}),
                                         text=True)
        torch.testing.assert_close(torch.tensor(json.loads(actual)), expected, atol=0.001, rtol=0.001)


if __name__ == "__main__":
    unittest.main()
