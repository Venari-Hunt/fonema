"""Reads text aloud in the voice of a short recording (src-tauri/src/aloud.rs, docs/aloud.md).

  voice.py get <model folder> <full|light>    downloads the model
  voice.py run <model folder>    one JSON request per line on stdin, one JSON answer per line on stdout
"""
import json
import os
import sys

import numpy as np

# always the versions this was tested with; their files are named because Hugging Face refuses to list them when it is busy (429)
MODELS = {
    "full": ("Qwen/Qwen3-TTS-12Hz-1.7B-Base", "fd4b254389122332181a7c3db7f27e918eec64e3"),
    "light": ("Qwen/Qwen3-TTS-12Hz-0.6B-Base", "5d83992436eae1d760afd27aff78a71d676296fc"),
}
# the big one last: it is there = all of it is there
FILES = [
    "config.json", "generation_config.json", "merges.txt", "preprocessor_config.json", "tokenizer_config.json", "vocab.json",
    "speech_tokenizer/config.json", "speech_tokenizer/configuration.json", "speech_tokenizer/preprocessor_config.json",
    "speech_tokenizer/model.safetensors", "model.safetensors",
]
# steps of sound the model makes per second
STEPS = 12.5
TRIES = 3


def bounds(text):
    """The shortest and longest a person takes to say this, in seconds. Outside it the model skipped words or went on by itself."""
    n = len(text)
    return n / 26, n / 7 + 2.5


def off(secs, text):
    """How far a reading is from what is possible; 0 = fine."""
    low, high = bounds(text)
    return max(low - secs, secs - high, 0.0)


def limit(text):
    """The model never stops on some readings: it is cut a little past the longest possible one."""
    return int((bounds(text)[1] + 1) * STEPS)


def trimmed(x, rate, keep=0.06):
    """Without the silence around it, so that the pauses are the ones asked for."""
    loud = np.flatnonzero(np.abs(x) > max(0.01, 0.02 * float(np.abs(x).max(initial=0))))
    if not len(loud):
        return x[:0]
    pad = int(keep * rate)
    return x[max(0, loud[0] - pad):loud[-1] + pad]


def say_all(lines, say, rate):
    """`say(text, seed)` gives the sound of one line; a reading that can't be right is tried again, and the best one kept."""
    out = []
    for line in lines:
        text, best, worst = line["text"], None, None
        for seed in range(TRIES):
            x = trimmed(np.asarray(say(text, seed), dtype="float32").reshape(-1), rate)
            bad = off(len(x) / rate, text)
            if best is None or bad < worst:
                best, worst = x, bad
            if not bad:
                break
        out += [best, np.zeros(int(line["pause"] * rate), dtype="float32")]
    return np.concatenate(out) if out else np.zeros(0, dtype="float32")


def get(folder, model):
    from huggingface_hub import hf_hub_download

    repo, version = MODELS[model]
    for name in FILES:
        hf_hub_download(repo, name, revision=version, local_dir=folder)


def run(folder):
    # as in worker.py: Windows' old encoding on pipes, and prints of libraries that must not reach the answers
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    out = sys.stdout
    sys.stdout = sys.stderr

    def send(obj):
        out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        out.flush()

    try:
        os.environ["HF_HUB_OFFLINE"] = "1"
        import soundfile as sf
        import torch
        from faster_qwen3_tts import FasterQwen3TTS

        model = FasterQwen3TTS.from_pretrained(folder)
    except Exception as e:  # noqa: BLE001
        send({"error": f"load: {e}"})
        sys.exit(1)
    send({"ready": True})

    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
            rate = model.sample_rate

            def say(text, seed):
                torch.manual_seed(7 + seed)
                waves, _ = model.generate_voice_clone(text=text, language=req["lang"], ref_audio=req["voice"], ref_text=req["words"], temperature=req.get("warmth", 0.9), max_new_tokens=limit(text))
                return waves[0]

            x = say_all(req["lines"], say, rate)
            sf.write(req["out"], x, rate, subtype="PCM_16")
            send({"secs": len(x) / rate})
        except Exception as e:  # noqa: BLE001
            send({"error": str(e)})


if __name__ == "__main__":
    {"get": get, "run": run}[sys.argv[1]](*sys.argv[2:])
