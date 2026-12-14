"""Read a bounded sample, then optionally analyze selected works locally."""

import argparse
import asyncio
import contextlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
CN = timezone(timedelta(hours=8))


def local_environment():
    env = os.environ.copy()
    config = HERE / "sources.local.json"
    if config.exists():
        values = json.loads(config.read_text(encoding="utf-8-sig"))
        for k in (
            "DY_ACCOUNT",
            "DY_REVIEW_ROOT",
            "DY_REVIEW_BRIDGE",
            "DY_IM_STATE",
            "DY_IM_MODULE",
        ):
            if k in values:
                env[k] = values[k]
    return env


def read_node(opts):
    request = dict(
        source=opts.source,
        name=opts.target,
        direction=opts.direction,
        pages=opts.pages,
        directoryPages=opts.directory_pages,
    )
    r = subprocess.run(
        ["node", "--no-warnings", str(HERE / "sources.mjs")],
        env=local_environment(),
        input=json.dumps(request).encode(),
        capture_output=True,
        timeout=70,
    )
    result = next(
        (
            json.loads(line[7:])
            for line in reversed(r.stdout.decode("utf8", "replace").splitlines())
            if line.startswith("RESULT ")
        ),
        {},
    )
    if r.returncode or not result.get("ok"):
        raise SystemExit("Read failed: " + result.get("code", "unavailable"))
    return result


async def posts(target, pages):
    import detail
    from src.interface.account import Account

    u = urlsplit(target)
    if u.scheme and (
        u.scheme != "https"
        or u.netloc not in ("www.douyin.com", "douyin.com", "v.douyin.com")
    ):
        raise SystemExit("Expected a Douyin profile, work URL or work ID")
    profile = re.fullmatch(r"/user/(MS4w[\w-]{10,200})/?", u.path) if u.scheme else None
    async with detail.TikTokDownloader() as app:
        app.check_config()
        await app.check_settings(False)
        p = app.parameter
        p.max_retry = 0
        if profile:
            uid = profile[1]
        else:
            if not u.scheme and not re.fullmatch(r"\d{15,22}", target):
                raise SystemExit("Supply a profile URL or one work by this creator")
            ids = (
                [target]
                if not u.scheme
                else list(
                    dict.fromkeys(
                        x
                        for x in await detail.TikTok(p, app.database).links.run(target)
                        if x
                    )
                )
            )
            if len(ids) != 1:
                raise SystemExit("Could not resolve one work")
            work = await detail.Detail(p, detail_id=str(ids[0])).run()
            if not work or str(work.get("aweme_id")) != str(ids[0]):
                raise SystemExit("Work mismatch")
            uid = (work.get("author") or {}).get("sec_uid")
        if not uid:
            raise SystemExit("Unknown creator")
        rows = []
        cursor = 0
        seen = set()
        for _ in range(pages):
            query = Account(p, sec_user_id=uid, tab="post", count=18, cursor=cursor)
            # Upstream forces post.pages to 99999. Never use its batch mode here.
            page = await query.run(single_page=True)
            for w in page or []:
                a = w.get("author") or {}
                if (
                    a.get("sec_uid") != uid
                    or not w.get("aweme_id")
                    or not w.get("video")
                    or w.get("images")
                ):
                    continue
                rows.append(
                    dict(
                        videoId=str(w["aweme_id"]),
                        title=w.get("desc", ""),
                        author=a.get("nickname", ""),
                        published=w.get("create_time"),
                        pinned=bool(w.get("is_top")),
                    )
                )
            if (
                not page
                or query.finished
                or not query.cursor
                or str(query.cursor) in seen
            ):
                break
            cursor = query.cursor
            seen.add(str(cursor))
        rows.sort(key=lambda r: int(r["published"] or 0), reverse=True)
        return dict(items=rows, sampled=len(rows))


def select(data, opts):
    found = {}
    for card in data["items"]:
        vid = card.get("videoId")
        if not isinstance(vid, str) or not re.fullmatch(r"[0-9]{15,22}", vid):
            continue
        if (
            opts.match.casefold()
            not in " ".join(
                str(card.get(k) or "") for k in ("title", "author", "videoId")
            ).casefold()
        ):
            continue
        if opts.source in ("friend", "group"):
            if type(card.get("fromMe")) is not bool:
                continue
            if opts.direction != "both" and card["fromMe"] != (
                opts.direction == "sent"
            ):
                continue
            card["beijing"] = (
                datetime.fromisoformat(card["sent"]).astimezone(CN).isoformat()
            )
        found.setdefault(
            vid,
            {
                **card,
                "source": opts.source,
                "url": "https://www.douyin.com/video/" + vid,
            },
        )
    return list(found.values())[: opts.limit]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", choices=["likes", "creator", "friend", "group", "search"])
    p.add_argument("target", nargs="?")
    p.add_argument("--direction", choices=["sent", "received", "both"], default="sent")
    p.add_argument("--pages", type=int, choices=range(1, 6), default=1)
    p.add_argument("--directory-pages", type=int, choices=range(1, 6), default=2)
    p.add_argument("--match", default="")
    p.add_argument("--limit", type=int, choices=range(1, 101), default=10)
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--summary", action="store_true")
    mode.add_argument("--analyze", action="store_true")
    p.add_argument("--device", choices=["cuda", "cpu"], default="cuda")
    p.add_argument("--audio-only", action="store_true")
    p.add_argument("--language", default="auto")
    p.set_defaults(max_mb=100, max_minutes=35, info=False)
    opts = p.parse_args()
    if (opts.source == "likes") != (opts.target is None) or opts.target == "":
        p.error("Provide one exact target except for likes")
    output = Path(os.environ.get("DY_HOME") or Path.home() / ".douyin-read").resolve()
    if opts.source == "creator":
        with (
            open(os.devnull, "w") as sink,
            contextlib.redirect_stdout(sink),
            contextlib.redirect_stderr(sink),
        ):
            data = asyncio.run(posts(opts.target, opts.pages))
    else:
        data = read_node(opts)
    rows = select(data, opts)
    result = dict(
        source=opts.source, partial=True, sampled=data["sampled"], selected=len(rows)
    )
    if opts.source in ("friend", "group"):
        result.update(
            sent=sum(r["fromMe"] for r in rows),
            received=sum(not r["fromMe"] for r in rows),
        )
    if not opts.summary:
        result["items"] = rows
    print(json.dumps(result, ensure_ascii=False), flush=True)
    if opts.analyze:
        if not rows:
            raise SystemExit("No matching work in sample")
        import doubao

        root = output / "doubao-analysis" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        doubao.analyze(rows[0], opts, root / rows[0]["videoId"])


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        raise SystemExit("Source unavailable: " + type(error).__name__)
