"""Fonema GPU worker: loads dialogrs once, then transcribes one 16 kHz mono WAV per request.

Protocol, one JSON object per line. In: {"wav": path, "lang": "en"|"pt"|null, "speakers": true|false}.
Out: {"ready": true} once, then per request {"words": [[text, start, end, speaker]], "speakers": [{"label", "emb", "secs"}]}
or {"error": message}. Times are seconds from the start of the WAV.
"""
import glob
import json
import os
import sys

site = os.path.join(sys.prefix, "Lib", "site-packages", "nvidia")
for d in glob.glob(os.path.join(site, "*", "bin")):
    os.add_dll_directory(d)
    os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
os.environ.setdefault("HF_HOME", "G:/AI/hf")

import dialogrs  # noqa: E402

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
        d = pipeline(req.get("lang")).transcribe_file(req["wav"])
        one = not req.get("speakers", True)
        words = []
        for t in d.turns:
            spk = "0" if one else str(t.speaker if t.speaker is not None else "0")
            for w in t.words:
                words.append([w.text, round(w.start, 3), round(w.end, 3), spk])
        speakers = [] if one else [
            {"label": str(c.label), "emb": [round(x, 5) for x in c.embedding], "secs": round(c.speech_seconds, 2)}
            for c in d.speakers
        ]
        send({"words": words, "speakers": speakers})
    except Exception as e:  # noqa: BLE001
        send({"error": str(e)})
