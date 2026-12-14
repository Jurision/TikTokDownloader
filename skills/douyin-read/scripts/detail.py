import sys
import os
import asyncio
import json
import argparse
import contextlib
from pathlib import Path
from runtime import configure, HOME

base = Path(os.environ.get("DY_DETAIL_ROOT") or HOME / "detail").resolve(strict=True)
os.chdir(base)
sys.path.insert(0, str(base))
from src.application import TikTokDownloader
from src.application.main_terminal import TikTok
from urllib.parse import urlsplit
import re
from src.interface.detail import Detail

configure()


async def main(link, *, playback=False):
    async with TikTokDownloader() as app:
        app.check_config()
        await app.check_settings(False)
        p = app.parameter
        p.max_retry = 0
        if link.isdigit():
            vid = link
        else:
            ids = list(
                dict.fromkeys(
                    i for i in await TikTok(p, app.database).links.run(link) if i
                )
            )
            if len(ids) != 1:
                raise SystemExit("Cannot resolve a single video ID")
            vid = str(ids[0])
        d = await Detail(p, detail_id=vid).run()
        if not d or str(d.get("aweme_id")) != vid:
            raise SystemExit("No matching detail")
        v = d.get("video") or {}
        if playback:
            return d
        return dict(
            video=vid,
            url="https://www.douyin.com/video/" + vid,
            author=(d.get("author") or {}).get("nickname"),
            description=d.get("desc"),
            duration_ms=v.get("duration"),
            published=d.get("create_time"),
            allow_download=(d.get("video_control") or {}).get("allow_download"),
            comments=(d.get("statistics") or {}).get("comment_count"),
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("work")
    link = parser.parse_args().work.strip()
    u = urlsplit(link)
    if not re.fullmatch("[0-9]{15,22}", link) and not (
        u.scheme == "https"
        and u.netloc in ["www.douyin.com", "douyin.com", "v.douyin.com"]
    ):
        parser.error("Expected a Douyin URL or ID")
    if m := re.fullmatch("/(?:video|note)/([0-9]{15,22})/?", u.path):
        link = m.group(1)
    try:
        with (
            open(os.devnull, "w") as sink,
            contextlib.redirect_stdout(sink),
            contextlib.redirect_stderr(sink),
        ):
            result = asyncio.run(main(link))
    except Exception as err:
        raise SystemExit("Detail unavailable: " + type(err).__name__)
    print(json.dumps(result, ensure_ascii=True))
