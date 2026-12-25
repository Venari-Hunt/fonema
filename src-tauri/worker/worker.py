"""Fonema GPU worker: loads dialogrs once, then transcribes one 16 kHz mono WAV per request.

Protocol, one JSON object per line. In: {"wav": path, "lang": "en"|"pt"|null, "speakers": true|false}, and "words" (the
words already known there, [text, start, end, voice]) to get only what they lack, with the voices of the words around it.
Out: {"ready": true} once, then per request {"words": [[text, start, end, speaker]], "speakers": [{"label", "emb", "secs"}]}
or {"error": message}. Times are seconds from the start of the WAV.
"""
import glob
import json
import os
import sys
import wave

import numpy as np

SR = 16000
# A pause between words this long is looked at, and heard again when the speaker finder found this much speech in it.
GAP = 1.0
SPEECH = 0.6
# Seconds of audio taken around a gap, in the order tried. The engine drops a whole stretch or not by where the audio is
# cut, so another cut mostly hears it; no single one always does (docs/transcription.md, "Speech the engine leaves out").
PADS = (5.0, 0.3, 30.0, 2.0, 12.0, 8.0, 1.0, 20.0)
# The engine is only given these lengths, in seconds: it keeps graphics memory for each new one, and clips of any length
# filled 8 GB within a few pieces, after which it crawls.
LENGTHS = (30, 60, 120, 240, 1200)
# How sure the engine must be of a second hearing, on average (0-1): real speech is near 1, a line it makes up is not.
SURE = 0.75


def load_engine():
    site = os.path.join(sys.prefix, "Lib", "site-packages", "nvidia")
    for d in glob.glob(os.path.join(site, "*", "bin")):
        os.add_dll_directory(d)
        os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
    import dialogrs

    return dialogrs


def read_wav(path):
    with wave.open(path, "rb") as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768


def sized(samples, start, least):
    """At least `least` seconds from `start` on, up to the next length the engine is given. Silence before the sound (a
    negative start) and after it."""
    first = int(start * SR)
    size = next((n * SR for n in LENGTHS if n >= least), int(least * SR))
    out = np.zeros(size, dtype=np.float32)
    lead = max(0, -first)
    part = samples[first + lead : first + size]
    out[lead : lead + len(part)] = part
    return out


def words_of(dialog, shift=0.0):
    """(text, start, end, speaker, how sure) for each word."""
    return [(w.text, w.start + shift, w.end + shift, t.speaker, w.confidence) for t in dialog.turns for w in t.words]


def speech_in(segments, a, b):
    """Seconds of a..b with somebody speaking; segments may overlap."""
    total, at = 0.0, a
    for s, e, _ in segments:
        s, e = max(s, at), min(e, b)
        if e > s:
            total += e - s
            at = e
    return total


def gaps(words, segments, a, b):
    """Pauses between the words of a..b that hold speech: (start, end, words before it, seconds of speech)."""
    found, before = [], a
    for i, (s, e) in enumerate([(w[1], w[2]) for w in words] + [(b, b)]):
        speech = speech_in(segments, before, s) if s - before > GAP else 0.0
        if speech >= SPEECH:
            found.append((before, s, i, speech))
        before = max(before, e)
    return found


def speaker_at(segments, a, b):
    """Who speaks at a..b, or the nearest one."""
    return max(segments, key=lambda s: min(s[1], b) - max(s[0], a))[2]


def bare(text):
    return "".join(c for c in text.lower() if c.isalnum())


def echo(got, beside, context):
    """How many words at the start of `got` are the ones `beside` it heard twice: up to 4, unless `context` (what this
    hearing has before them) ends the same way, for then the reader does say them twice."""
    for k in range(min(4, len(got), len(beside)), 0, -1):
        same = [bare(w[0]) for w in beside[-k:]]
        if [bare(w[0]) for w in got[:k]] == same:
            return 0 if [bare(w[0]) for w in context[-k:]] == same else k
    return 0


def fit(heard, a, b, before, after):
    """The words of `heard` that belong in the gap a..b, without the neighbors heard twice, kept inside it."""
    i = next((i for i, w in enumerate(heard) if (w[1] + w[2]) / 2 >= a), len(heard))
    j = next((j for j, w in enumerate(heard) if (w[1] + w[2]) / 2 > b), len(heard))
    i += echo(heard[i:j], before, heard[:i])
    j -= echo(heard[i:j][::-1], after[::-1], heard[j:][::-1])
    return [(t, max(s, a), min(e, b), k, c) for t, s, e, k, c in heard[i:j]]


def rushed(words):
    """The numbers of words nobody can say that fast: six within 0.6 s (real speech stays under six in 0.7)."""
    return {k for i in range(len(words) - 5) if words[i + 5][2] - words[i][1] < 0.6 for k in range(i, i + 6)}


def stuck(got):
    """The engine sometimes loops on a few words, and is sure of them: too many in no time, or the same ones 3 times over."""
    if rushed(got):
        return True
    text = [bare(w[0]) for w in got]
    return any(text[i : i + n] == text[i + n : i + 2 * n] == text[i + 2 * n : i + 3 * n] for n in range(2, 7) for i in range(len(text) - 3 * n + 1))


def missing(words, segments, samples, hear):
    """Hears again the speech that has no words: [(words before it, the words found there)]."""
    segments = sorted(segments)
    length = len(samples) / SR
    found = []
    for a, b, i, left in gaps(words, segments, 0.0, length):
        best = []
        for pad in PADS:
            s = a - pad  # before the sound at a piece's start: silence there still makes it another cut
            heard = hear(sized(samples, s, min(length, b + pad) - s), s)
            got = fit(heard, a, b, words[max(0, i - 4) : i], words[i : i + 4])
            if not got or stuck(got) or sum(w[4] for w in got) / len(got) < SURE:
                continue
            still = sum(g[3] for g in gaps(got, segments, a, b))
            if still < left:
                best, left = got, still
            if left < SPEECH:
                break
        if best:
            found.append((i, [(t, s, e, speaker_at(segments, s, e), c) for t, s, e, _, c in best]))
    return found


def put_in(words, found):
    out, done = [], 0
    for i, new in found:
        out += words[done:i] + new
        done = i
    return out + words[done:]


def known_voices(found, words, segments):
    """The found words with the voices `words` use: a speaker's voice is the one most of the known words there have."""
    votes = {}
    for w in words if found else []:
        votes.setdefault(speaker_at(segments, w[1], w[2]), []).append(w[3])
    out = []
    for i, new in found:
        near = words[i - 1 if i else 0][3] if words else 0
        for t, s, e, k, c in new:
            v = votes.get(k, [near])
            out.append((t, s, e, max(set(v), key=v.count), c))
    return out


def transcribe(pipe, samples, known=None):
    length = len(samples) / SR
    dialog = pipe.transcribe(sized(samples, 0.0, length))
    segments = [(s.start, s.end, s.speaker) for s in dialog.segments]

    def hear(part, at):
        try:
            return words_of(pipe.transcribe(part), at)
        except Exception:  # noqa: BLE001 - a clip the engine refuses must not cost the piece it already heard
            return []

    words = known
    if known is None:
        heard = [w for w in words_of(dialog) if w[1] < length]
        made_up = rushed(heard)
        words = [w for i, w in enumerate(heard) if i not in made_up]
    found = missing(words, segments, samples, hear)
    return (put_in(words, found) if known is None else known_voices(found, known, segments)), dialog.speakers


def main():
    # Python writes to a pipe in Windows' old encoding (cp1252 on most PCs), and Fonema reads UTF-8: "ação" ended the piece.
    # Not seen on a PC with Windows' own "use UTF-8" switch on (2026-12-25).
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    out = sys.stdout
    sys.stdout = sys.stderr  # library prints must never corrupt the protocol

    def send(obj):
        out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        out.flush()

    pipes = {}

    def pipeline(lang):
        if lang not in pipes:
            pipes.clear()
            pipes[lang] = dialogrs.Pipeline.from_pretrained(language=lang)
        return pipes[lang]

    try:
        dialogrs = load_engine()
        pipeline(None)
    except Exception as e:  # noqa: BLE001
        send({"error": f"load: {e}"})
        sys.exit(1)
    send({"ready": True})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            words, voices = transcribe(pipeline(req.get("lang")), read_wav(req["wav"]), req.get("words"))
            one = not req.get("speakers", True)
            send({
                "words": [[t, round(s, 3), round(e, 3), "0" if one or k is None else str(k)] for t, s, e, k, _ in words],
                "speakers": [] if one else [
                    {"label": str(c.label), "emb": [round(x, 5) for x in c.embedding], "secs": round(c.speech_seconds, 2)}
                    for c in voices
                ],
            })
        except Exception as e:  # noqa: BLE001
            send({"error": str(e)})


if __name__ == "__main__":
    main()
