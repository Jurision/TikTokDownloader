"""One Douyin work per invocation. Keep CSV and reports isolated."""

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from threads import collect
from datetime import datetime
from urllib.parse import urlsplit

from runtime import HOME, configure, REPO

root = REPO
parser = argparse.ArgumentParser()
parser.add_argument("work")
parser.add_argument("--pages", type=int, default=1)
parser.add_argument(
    "--threads", type=int, default=0, help="number of parent comments to expand"
)
parser.add_argument("--reply-pages", type=int, default=1)
args = parser.parse_args()
if min(args.pages, args.reply_pages) < 1 or args.threads < 0:
    parser.error("invalid limits")
link = args.work.strip()
if not re.fullmatch(r"[0-9]{15,22}", link):
    u = urlsplit(link)
    if u.scheme != "https" or u.netloc not in (
        "www.douyin.com",
        "v.douyin.com",
        "douyin.com",
    ):
        parser.error("pass one Douyin URL or video ID")
out = HOME / "reports" / datetime.now().strftime("dy-%Y%m%d-%H%M%S-%f")
out.mkdir(parents=True)
os.chdir(root)
sys.path.insert(0, str(root))
from tools.fetch_comments import TikTokDownloader, TikTok
from src.interface import Comment

configure()


async def read():
    async with TikTokDownloader() as app:
        app.check_config()
        await app.check_settings(False)
        app.parameter.root = out
        app.parameter.max_retry = 0
        tk = TikTok(app.parameter, app.database)
        ids = (
            [link]
            if link.isdigit()
            else list(dict.fromkeys(i for i in await tk.links.run(link) if i))
        )
        if len(ids) != 1 or not re.fullmatch(r"[0-9]{15,22}", str(ids[0])):
            raise SystemExit("Could not resolve one video")
        vid = str(ids[0])
        raw = await Comment(
            app.parameter,
            detail_id=vid,
            pages=args.pages,
            count=20 if args.threads else 10,
        ).run()
        return await collect(tk, vid, raw, args)


data = asyncio.run(read())
file = out / "sample.json"
file.write_text(json.dumps([data], ensure_ascii=False, indent=2), encoding="utf-8")
print(
    "SAMPLE",
    file,
    data["comment_count"],
    data["reply_count"],
    len(data["replies"]),
    flush=True,
)
subprocess.run(
    [sys.executable, str(root / "tools" / "make_report.py"), str(file)], check=True
)
