import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import discover


class SourceTests(unittest.TestCase):
    def test_filter_before_dedup(self):
        card = dict(videoId="1" * 19, title="Topic", sent="2025-01-01T20:00:00Z")
        data = {"items": [dict(card, fromMe=x) for x in [True, False, False]]}
        opts = SimpleNamespace(source="group", direction="received", match="topic", limit=1)
        result = discover.select(data, opts)
        self.assertEqual(len(result), 1)
        self.assertFalse(result[0]["fromMe"])
        self.assertEqual(result[0]["beijing"], "2025-01-02T04:00:00+08:00")

    def test_missing_target_never_substituted(self):
        opts = SimpleNamespace(source="likes", match="absent", limit=10)
        self.assertFalse(discover.select({"items": [{"videoId": "1" * 19}]}, opts))
