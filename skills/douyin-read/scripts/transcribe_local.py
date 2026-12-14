"""Offline ASR worker. Run only with the existing faster-whisper environment."""

import json
import os
from pathlib import Path
import sys

os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", OMP_NUM_THREADS="2")
import numpy as np
import ctranslate2

os.environ["PATH"] = (
    str(Path(ctranslate2.__file__).parent) + os.pathsep + os.environ["PATH"]
)
from faster_whisper import WhisperModel

source, dest, device, lang = sys.argv[1:]
model_dir = Path(os.environ["DY_MODEL"]).resolve(strict=True)
model = WhisperModel(
    str(model_dir),
    device=device,
    local_files_only=True,
    compute_type="int8_float16" if device == "cuda" else "int8",
    cpu_threads=2,
)
audio = np.memmap(source, dtype="float32", mode="r")
segments, info = model.transcribe(
    audio,
    language=None if lang == "auto" else lang,
    beam_size=1,
    condition_on_previous_text=False,
)


def stamp(s):
    m, sec = divmod(round(s * 10), 600)
    return f"{m:02d}:{sec / 10:04.1f}"


stats = dict(
    language=info.language, duration=info.duration, segments=0, last=0, gaps=[]
)
with open(dest, "w", encoding="utf-8") as f:
    for s in segments:
        if not s.text.strip():
            continue
        if s.start - stats["last"] > 8:
            stats["gaps"].append([round(stats["last"], 1), round(s.start, 1)])
        print(
            f"[{stamp(s.start)} - {stamp(s.end)}] {s.text.strip()}", file=f, flush=True
        )
        stats.update(segments=stats["segments"] + 1, last=round(s.end, 2))
if info.duration - stats["last"] > 8:
    stats["gaps"].append([stats["last"], round(info.duration, 1)])
print(json.dumps(stats))
