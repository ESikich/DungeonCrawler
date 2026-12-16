import json
import random
import subprocess
import tempfile
import unittest
from itertools import count
from pathlib import Path
from unittest.mock import patch

import torch
from continuous import Board
from train import CHECKPOINT, sketches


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

    def generate(self, sources):
        maps = []
        for source in sources:
            seed = next(self.seeds)
            maps.append({"id": str(seed), "source": source, "seed": seed, "section": {"x": 0, "y": 0},
                         "tiles": "0" * 425, "entrance": None})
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
