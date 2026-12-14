"""Read a verified outgoing Doubao share; never launch a browser or retain media."""

import argparse
import asyncio
import contextlib
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
from runtime import HOME

READER = HERE / "read-doubao.mjs"
ASR = os.environ.get("DY_ASR_PYTHON") or sys.executable
CN = timezone(timedelta(hours=8))


def select(items, match="", count=1):
    chosen = {}
    for c in sorted(items, key=lambda x: x["sent"], reverse=True):
        vid = c.get("videoId", "")
        if c.get("fromMe") is not True or not re.fullmatch(r"\d{15,22}", vid):
            continue
        if (
            match
            and match.casefold()
            not in " ".join([vid, c["author"], c["title"]]).casefold()
        ):
            continue
        chosen.setdefault(
            vid,
            {
                **c,
                "beijing": datetime.fromisoformat(c["sent"]).astimezone(CN).isoformat(),
            },
        )
    return list(chosen.values())[:count]


def recent():
    r = subprocess.run(
        ["node", "--no-warnings", str(READER), "12"], capture_output=True, timeout=42
    )
    lines = [
        s[7:]
        for s in r.stdout.decode("utf-8", "replace").splitlines()
        if s.startswith("RESULT ")
    ]
    obj = json.loads(lines[-1]) if lines else {}
    if r.returncode or not obj.get("ok") or obj.get("conversation") != "豆包":
        raise SystemExit("Doubao read failed: " + str(obj.get("code", "no-result")))
    return obj["items"]


def urls(addr):
    values = addr.get("url_list") or []
    if isinstance(values, dict):
        values = [values.get(k) for k in ("main_url", "backup_url", "fallback_url")]
    return [u for u in values if isinstance(u, str) and u.startswith("https://")]


def process_stream(addresses, target, ffargs, maximum):
    from curl_cffi import requests

    for u in dict.fromkeys(addresses):
        try:
            with (
                requests.Session() as session,
                session.stream("GET", u, timeout=45) as response,
            ):
                if response.status_code != 200 or "text/" in response.headers.get(
                    "content-type", ""
                ):
                    continue
                if int(response.headers.get("content-length", 0)) > maximum:
                    continue
                data = bytearray()
                for part in response.iter_content():
                    data.extend(part)
                    if len(data) > maximum:
                        break
                if not data or len(data) > maximum:
                    continue
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-v",
                    "error",
                    "-xerror",
                    "-threads",
                    "2",
                    "-protocol_whitelist",
                    "cache,pipe",
                    "-read_ahead_limit",
                    "-1",
                    "-i",
                    "cache:pipe:0",
                    *ffargs,
                    "-y",
                    str(target),
                ],
                input=data,
                capture_output=True,
                timeout=120,
            )
            if not proc.returncode and target.is_file() and target.stat().st_size:
                return True
        except (requests.RequestsError, ValueError, subprocess.TimeoutExpired):
            continue
    target.unlink(missing_ok=True)
    return False


def check_transcript(stats, seconds):
    if not (
        stats["segments"] > 0
        and abs(stats["duration"] - seconds) <= 1
        and 0 < stats["last"] <= stats["duration"] + 1
    ):
        raise SystemExit("ASR coverage uncertain. Inspect partial.txt.")


def analyze(card, opts, folder):
    vid = card["videoId"]
    with (
        open(os.devnull, "w") as sink,
        contextlib.redirect_stdout(sink),
        contextlib.redirect_stderr(sink),
    ):
        from detail import main as get_detail

        d = asyncio.run(get_detail(vid, playback=True))
    if str(d.get("aweme_id")) != vid:
        raise SystemExit("Detail mismatch")
    v = d.get("video") or {}
    seconds = float(v.get("duration") or 0) / 1000
    if not math.isfinite(seconds) or seconds <= 0:
        raise SystemExit("No valid video duration")
    folder.mkdir(parents=True, exist_ok=False)
    meta = {
        "share": card,
        "url": "https://www.douyin.com/video/" + vid,
        "seconds": seconds,
        "author": (d.get("author") or {}).get("nickname"),
        "caption": d.get("desc"),
        "chapters": [
            {k: c.get(k) for k in ("timestamp", "desc", "detail")}
            for c in d.get("chapter_list") or []
        ],
        "transcript": None,
        "frames": None,
    }

    def save():
        (folder / "evidence.json").write_text(
            json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf8"
        )

    save()
    print("TARGET", vid, seconds, folder, flush=True)
    if opts.info:
        return
    if seconds > opts.max_minutes * 60:
        raise SystemExit(
            "Duration exceeds current budget. Review evidence.json before continuing."
        )
    tracks = [b["play_addr"] for b in v.get("bit_rate") or [] if b.get("play_addr")]
    tracks.sort(key=lambda a: abs((a.get("data_size") or 0) - seconds * 12500))
    video_urls = [u for t in tracks[:2] for u in urls(t)] or urls(
        v.get("play_addr") or {}
    )
    audio_urls = [
        u
        for a in v.get("bit_rate_audio") or []
        for u in urls(a.get("audio_meta") or {})
    ]
    with tempfile.TemporaryDirectory(dir=folder) as scratch:
        raw = Path(scratch) / "audio.f32"
        success = process_stream(
            audio_urls[:3] + video_urls[:2],
            raw,
            ["-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le"],
            opts.max_mb * 1000000,
        )
        if not success:
            raise SystemExit("Playback audio unavailable. Only metadata verified.")
        decoded = raw.stat().st_size / 64000
        meta["decoded_seconds"] = decoded
        meta["duration_match"] = abs(decoded - seconds) <= 1
        save()
        if not meta["duration_match"]:
            raise SystemExit("Audio duration mismatch. No full transcript.")
        partial = folder / "partial.txt"
        result = subprocess.run(
            [
                str(ASR),
                "-B",
                str(HERE / "transcribe_local.py"),
                str(raw),
                str(partial),
                opts.device,
                opts.language,
            ],
            capture_output=True,
            timeout=max(150, seconds * 2),
        )
        if result.returncode:
            raise SystemExit(
                "Local ASR failed. Check offline model and available device memory."
            )
        stats = json.loads(result.stdout.decode().strip().splitlines()[-1])
        check_transcript(stats, seconds)
        partial.replace(folder / "transcript.txt")
        meta.update(transcript="transcript.txt", asr=stats)
        save()
    if not opts.audio_only and video_urls:
        ok = process_stream(
            video_urls[:3],
            folder / "overview.jpg",
            [
                "-an",
                "-vf",
                f"fps=16/{seconds},scale=240:320:force_original_aspect_ratio=decrease,pad=240:320:(ow-iw)/2:(oh-ih)/2,tile=4x4",
                "-frames:v",
                "1",
            ],
            opts.max_mb * 1000000,
        )
        meta["frames"] = "overview.jpg" if ok else None
        save()
    print(
        "DONE",
        vid,
        stats["segments"],
        stats["last"],
        "gaps",
        len(stats["gaps"]),
        "frames",
        meta["frames"],
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--match", default="")
    parser.add_argument("--count", type=int, choices=range(1, 13), default=1)
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--info", action="store_true")
    parser.add_argument("--audio-only", action="store_true")
    parser.add_argument("--max-minutes", type=float, default=35)
    parser.add_argument("--max-mb", type=int, default=100)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    parser.add_argument("--language", default="auto")
    opts = parser.parse_args()
    folder = HOME / "doubao-analysis" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    cards = select(recent(), opts.match, 12 if opts.list else opts.count)
    if not cards:
        raise SystemExit("No matching outgoing video in recent sample")
    if opts.list:
        print(json.dumps(cards, ensure_ascii=False))
        return
    if len(cards) < opts.count:
        print("Limited recent sample:", len(cards), flush=True)
    for card in cards:
        analyze(card, opts, folder / card["videoId"])


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        raise SystemExit("Background analysis failed: " + type(e).__name__)
