"""Offline tests. Never open an account or call a platform."""

import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import doubao
import threads


class AgentTests(unittest.IsolatedAsyncioTestCase):
    def test_share_selection(self):
        card = dict(
            videoId="1" * 19,
            title="demo",
            author="sample",
            sent="2025-01-01T18:00:00Z",
            fromMe=True,
        )
        rows = [
            dict(card, fromMe=False, videoId="2" * 19),
            card,
            dict(card, sent="2024-01-01T18:00:00Z"),
        ]
        result = doubao.select(rows, "DEMO", 3)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["videoId"], card["videoId"])
        self.assertEqual(result[0]["beijing"], "2025-01-02T02:00:00+08:00")
        self.assertFalse(doubao.select(rows, "missing"))

    async def test_embedded_before_failure(self):
        def parent(i):
            return dict(
                cid=i,
                reply_comment_total=3,
                reply_comment=[
                    dict(cid=i + "a", reply_id=i),
                    dict(cid=i + "a", reply_id=i),
                    dict(cid=i + "b", reply_id="other"),
                    dict(cid=i + "c", reply_id=i, aweme_id="other"),
                ],
            )

        api = SimpleNamespace(
            save_comment=AsyncMock(side_effect=lambda _, rows: rows),
            reply_handle=AsyncMock(return_value=[]),
        )
        with patch("threads.asyncio.sleep", new_callable=AsyncMock):
            data = await threads.collect(
                api,
                "test",
                [parent(i) for i in "abc"] + [dict(cid="d", reply_comment_total=1)],
                SimpleNamespace(pages=1, threads=4, reply_pages=1),
            )
        self.assertEqual(data["reply_count"], 3)
        self.assertEqual(data["empty_expansions"], ["a", "b"])
        self.assertEqual(data["incomplete_threads"], list("abc"))
        self.assertEqual(data["unattempted_threads"], ["d"])
        self.assertTrue(data["partial"])

    async def test_merge(self):
        child = dict(cid="x", reply_id="p")
        api = SimpleNamespace(
            save_comment=AsyncMock(side_effect=lambda _, rows: rows),
            reply_handle=AsyncMock(
                return_value=[
                    child,
                    dict(cid="y", reply_id="p"),
                    dict(cid="z", reply_id="q"),
                ]
            ),
        )
        with patch("threads.asyncio.sleep", new_callable=AsyncMock):
            data = await threads.collect(
                api,
                "test",
                [dict(cid="p", reply_comment_total=2, reply_comment=[child])],
                SimpleNamespace(pages=1, threads=1, reply_pages=1),
            )
        self.assertEqual([r["cid"] for r in data["replies"]["p"]], ["x", "y"])
        self.assertFalse(data["incomplete_threads"])

    def test_transcript_cannot_outlast_audio(self):
        with self.assertRaisesRegex(SystemExit, "coverage uncertain"):
            doubao.check_transcript(dict(segments=1, duration=2, last=30), 2)
        doubao.check_transcript(dict(segments=1, duration=2, last=1.9), 2)

    def test_duration_check(self):
        def fake_stream(addresses, target, *args):
            target.write_bytes(bytes(64000))
            return True

        card = dict(videoId="demo")
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(
                sys.modules,
                {
                    "detail": SimpleNamespace(
                        main=AsyncMock(
                            return_value=dict(
                                aweme_id="demo", video=dict(duration=5000)
                            )
                        )
                    )
                },
            ),
            patch.object(doubao, "process_stream", fake_stream),
        ):
            folder = Path(tmp) / "run"
            with self.assertRaisesRegex(SystemExit, "duration mismatch"):
                doubao.analyze(
                    card, SimpleNamespace(info=False, max_minutes=1, max_mb=1), folder
                )
            self.assertFalse(list(folder.rglob("*.f32")))
            self.assertFalse((folder / "transcript.txt").exists())
