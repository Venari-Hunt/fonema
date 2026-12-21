import json, os, sys, time, glob

site = os.path.join(sys.prefix, "Lib", "site-packages", "nvidia")
for d in glob.glob(os.path.join(site, "*", "bin")):
    os.add_dll_directory(d)
    os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
os.environ.setdefault("HF_HOME", "G:/AI/hf")

import dialogrs

wav, out = sys.argv[1], sys.argv[2]
t0 = time.time()
p = dialogrs.Pipeline.from_pretrained(language=sys.argv[3] if len(sys.argv) > 3 else None)
t1 = time.time()
d = p.transcribe_file(wav)
t2 = time.time()

turns = []
for t in d.turns:
    turns.append({
        "speaker": str(t.speaker), "start": t.start, "end": t.end,
        "words": [{"w": w.text, "s": round(w.start, 3), "e": round(w.end, 3)} for w in t.words],
    })
json.dump({"load_s": t1 - t0, "run_s": t2 - t1, "turns": turns}, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
words = sum(len(t["words"]) for t in turns)
print(f"load {t1-t0:.1f}s run {t2-t1:.1f}s turns {len(turns)} words {words} speakers {sorted({t['speaker'] for t in turns})}")
for t in turns[:12]:
    print(t["speaker"], f"{t['start']:.1f}-{t['end']:.1f}", " ".join(w["w"] for w in t["words"])[:110])
