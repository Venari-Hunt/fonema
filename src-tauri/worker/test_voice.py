"""Rules of voice.py, without the engine: python -m unittest discover src-tauri/worker"""
import unittest

import numpy as np

import voice

RATE = 1000
TEXT = "The old keeper watched the fog roll over the harbor."


def sound(secs, quiet=0.0):
    return np.concatenate([np.zeros(int(quiet * RATE)), np.full(int(secs * RATE), 0.5), np.zeros(int(quiet * RATE))])


class Voice(unittest.TestCase):
    def test_a_normal_reading_is_fine_and_a_wild_one_is_not(self):
        self.assertEqual(voice.off(3.5, TEXT), 0)
        self.assertGreater(voice.off(0.4, TEXT), 0)
        self.assertGreater(voice.off(60, TEXT), 0)
        self.assertGreater(voice.limit(TEXT), 3.5 * voice.STEPS)
        # one short word can take its time
        self.assertEqual(voice.off(1.2, "No."), 0)

    def test_silence_around_goes_and_pauses_are_the_ones_asked_for(self):
        x = voice.say_all([{"text": TEXT, "pause": 0.5}, {"text": TEXT, "pause": 1.0}], lambda t, s: sound(3.5, 2), RATE)
        self.assertAlmostEqual(len(x) / RATE, 2 * (3.5 + 0.12) + 1.5, delta=0.05)

    def test_a_bad_reading_is_tried_again(self):
        seeds = []

        def say(_, seed):
            seeds.append(seed)
            return sound([60, 0.2, 3.5][seed])

        x = voice.say_all([{"text": TEXT, "pause": 0}], say, RATE)
        self.assertEqual(seeds, [0, 1, 2])
        self.assertAlmostEqual(len(x) / RATE, 3.5, delta=0.2)

    def test_when_none_is_right_the_closest_is_kept(self):
        x = voice.say_all([{"text": TEXT, "pause": 0}], lambda _, seed: sound([60, 12, 30][seed]), RATE)
        self.assertAlmostEqual(len(x) / RATE, 12, delta=0.2)

    def test_a_silent_answer_does_not_stop_the_rest(self):
        x = voice.say_all([{"text": TEXT, "pause": 0.5}, {"text": TEXT, "pause": 0}], lambda t, s: np.zeros(100), RATE)
        self.assertEqual(len(x), 500)


if __name__ == "__main__":
    unittest.main()
