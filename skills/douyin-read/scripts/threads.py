"""Keep embedded replies even if subsequent expansions are empty."""

import asyncio
from datetime import datetime


def unique(rows):
    return list({str(r["cid"]): r for r in rows if r.get("cid")}.values())


async def collect(tk, vid, raw, args):
    raw = [c for c in raw if c.get("cid") and str(c.get("aweme_id") or vid) == vid]
    embedded = {}
    for c in raw:
        cid = str(c["cid"])
        for r in c.get("reply_comment") or []:
            if (
                r.get("cid")
                and str(r["cid"]) != cid
                and str(r.get("reply_id")) == cid
                and str(r.get("aweme_id") or vid) == vid
            ):
                embedded.setdefault(cid, []).append(r)
    rows = unique(await tk.save_comment(vid, raw) if raw else [])
    if not rows:
        raise SystemExit("No usable comments returned. Check page and login.")
    totals = {str(c["cid"]): int(c.get("reply_comment_total") or 0) for c in rows}
    parents = [cid for cid in totals if totals[cid] > 0 or cid in embedded]
    replies = {}
    embedded_ids = []
    parents.sort(key=lambda cid: not embedded.get(cid))
    selected = parents[: args.threads]
    included = unique([r for cid in selected for r in embedded.get(cid, [])])
    if included:
        for r in await tk.save_comment(vid, included):
            cid = str(r.get("reply_id"))
            if cid in selected and r.get("cid"):
                replies.setdefault(cid, []).append(r)
        embedded_ids = list(replies)
    attempted = []
    failures = []
    for cid in selected:
        if cid in replies and len(replies[cid]) >= totals[cid]:
            continue
        if len(failures) >= 2:
            break
        await asyncio.sleep(1)
        attempted.append(cid)
        source = (
            await tk.reply_handle(
                vid, cid, pages=args.reply_pages, count=20, source=True
            )
            or []
        )
        valid = [
            r
            for r in source
            if str(r.get("reply_id")) == cid
            and str(r.get("aweme_id") or vid) == vid
            and r.get("cid")
            and str(r["cid"]) != cid
        ]
        sub = await tk.save_comment(vid, valid) if valid else []
        if sub:
            replies[cid] = unique(replies.get(cid, []) + sub)
        else:
            failures.append(cid)
    misses = [cid for cid in attempted if cid not in replies]
    return dict(
        platform="抖音",
        source_url="https://www.douyin.com/video/" + vid,
        detail_id=vid,
        collected_at=datetime.now().isoformat(timespec="seconds"),
        partial=True,
        comment_count=len(rows),
        reply_count=sum(map(len, replies.values())),
        limits=dict(
            pages=args.pages, threads=args.threads, reply_pages=args.reply_pages
        ),
        expanded_attempts=attempted,
        empty_expansions=failures,
        incomplete_threads=[cid for cid in replies if len(replies[cid]) < totals[cid]],
        unattempted_threads=[
            cid for cid in parents if cid not in attempted and cid not in replies
        ],
        embedded_threads=embedded_ids,
        missing_threads=misses,
        comments=rows,
        replies=replies,
    )
