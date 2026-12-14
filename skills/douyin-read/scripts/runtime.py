"""Private state is separate from the checkout and the legacy CLI."""

import json
import os
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
HOME = (
    Path(os.environ.get("DY_HOME") or Path.home() / ".douyin-read")
    .expanduser()
    .resolve()
)
if HOME.is_relative_to(REPO):
    raise SystemExit("Place DY_HOME outside the checkout")


def configure():
    from src.config import Settings

    settings = Path(os.environ.get("DY_SETTINGS") or HOME / "settings.json")
    if not settings.is_absolute() or not settings.is_file():
        raise SystemExit("Set DY_SETTINGS to an existing absolute path")

    def read(self):
        cfg = json.loads(settings.read_text(encoding="utf-8-sig"))
        cfg.update(root=str(HOME), cookie_tiktok="", max_retry=0)
        return cfg

    HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    Settings.read = read
    Settings.update = lambda *a, **k: None
