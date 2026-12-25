"""The worker's own rules, without the engine: `python -m unittest discover src-tauri/worker` (needs numpy)."""
import json
import os
import subprocess
import sys
import unittest

import numpy as np

from worker import LENGTHS, PADS, SR, fit, gaps, known_voices, missing, put_in, rushed, sized, stuck


def said(text, at, sure=1.0, step=0.5):
    return [(t, at + i * step, at + i * step + 0.4, "A", sure) for i, t in enumerate(text.split())]


def texts(words):
    return " ".join(w[0] for w in words)


class Gaps(unittest.TestCase):
    def test_only_pauses_with_speech_count(self):
        words = said("one two", 0) + said("three", 10) + said("four", 20)
        found = gaps(words, [(0, 1, "A"), (4, 9, "A"), (10, 10.4, "A"), (20, 21, "A")], 0, 21)
        self.assertEqual([(g[0], g[1], g[2]) for g in found], [(0.9, 10, 2)])

    def test_speech_at_the_very_end_counts(self):
        self.assertEqual(len(gaps(said("one", 0), [(0, 9, "A")], 0, 9)), 1)


class Fit(unittest.TestCase):
    before, after = said("the regular", 9), said("but if", 20)

    def test_a_neighbor_heard_twice_is_dropped(self):
        got = fit(said("the regular order", 10.1), 10, 20, self.before, self.after)
        self.assertEqual(texts(got), "order")
        got = fit(said("order but if", 18.4), 10, 20, self.before, self.after)
        self.assertEqual(texts(got), "order")

    def test_words_the_reader_says_twice_stay(self):
        heard = said("the regular the regular order", 9)
        self.assertEqual(texts(fit(heard, 10, 20, self.before, self.after)), "the regular order")


class Missing(unittest.TestCase):
    words = said("one two", 0) + said("ten", 10)
    speech = [(0, 10.4, "A")]
    sound = np.zeros(int(10.4 * SR), dtype=np.float32)

    def test_tries_another_cut_until_the_speech_is_heard(self):
        tries = []

        def hear(part, at):
            tries.append(len(part))
            return said("three four five six seven eight nine", 1.1, step=1.3) if len(tries) == 3 else []

        found = missing(self.words, self.speech, self.sound, hear)
        self.assertEqual(texts(put_in(self.words, found)), "one two three four five six seven eight nine ten")
        self.assertEqual(len(tries), 3)

    def test_a_line_the_engine_is_unsure_of_stays_out(self):
        self.assertEqual(missing(self.words, self.speech, self.sound, lambda part, at: said("a good idea", 3, sure=0.5)), [])


class Stuck(unittest.TestCase):
    def test_only_the_rushed_words_are_found(self):
        words = said("a cloth", 0) + said("if not sure if not sure", 2, step=0.02) + said("it is", 5)
        self.assertEqual(rushed(words), set(range(2, 8)))

    def test_loops_are_thrown_away_and_real_repeats_are_not(self):
        self.assertTrue(stuck(said("if not sure if not sure if not sure", 0)))
        self.assertTrue(stuck(said("one two three four five six", 0, step=0.02)))
        self.assertFalse(stuck(said("no no no it is not sure it is not sure", 0)))


class Accents(unittest.TestCase):
    def test_words_travel_as_utf8_on_any_pc(self):
        # the engine stands in: it "hears" the words it was sent
        code = """
import sys, types, worker
worker.load_engine = lambda: types.SimpleNamespace(Pipeline=types.SimpleNamespace(from_pretrained=lambda language: None))
worker.read_wav = lambda path: None
worker.transcribe = lambda pipe, samples, known=None: ([(w[0] + ("" if w[0] == "a\u00e7\u00e3o" else " wrong"), 0, 1, 0, 1.0) for w in known], [])
worker.main()
"""
        ask = json.dumps({"wav": "x", "speakers": False, "words": [["ação", 0, 1, 0]]}, ensure_ascii=False) + "\n"
        # what Python picks by itself on most Windows PCs
        env = {**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"}
        got = subprocess.run([sys.executable, "-c", code], input=ask.encode(), capture_output=True, env=env, cwd=os.path.dirname(os.path.abspath(__file__)))
        self.assertEqual(json.loads(got.stdout.decode("utf-8").splitlines()[1])["words"][0][0], "ação", got.stderr)


class Sized(unittest.TestCase):
    def test_the_engine_only_gets_its_few_lengths(self):
        sound = np.ones(100 * SR, dtype=np.float32)
        self.assertEqual({len(sized(sound, 0.0, n)) / SR for n in (1, 30, 31, 75, 100, 130, 1134.3)}, set(LENGTHS))
        end = sized(sound, 90.0, 10.0)
        self.assertEqual((end[: 10 * SR].min(), end[10 * SR :].max()), (1.0, 0.0))
        early = sized(sound, -5.0, 20.0)
        self.assertEqual((early[: 5 * SR].max(), early[5 * SR :].min(), len(early)), (0.0, 1.0, 30 * SR))

    def test_a_gap_at_the_start_gets_other_cuts_too(self):
        starts = set()
        missing(said("ten", 10), [(0, 10.4, "A")], np.ones(int(10.4 * SR), dtype=np.float32), lambda part, at: starts.add(at) or [])
        self.assertEqual(len(starts), len(PADS))


class Voices(unittest.TestCase):
    def test_found_words_take_the_voice_known_there(self):
        words = [["a", 0, 1, 4], ["b", 1, 2, 4], ["c", 20, 21, 7]]
        segments = [(0, 10, "S0"), (15, 22, "S1")]
        found = [(2, [("x", 5, 6, "S0", 1.0), ("y", 16, 17, "S1", 1.0), ("z", 12, 13, "S2", 1.0)])]
        self.assertEqual([w[3] for w in known_voices(found, words, segments)], [4, 7, 4])


if __name__ == "__main__":
    unittest.main()
