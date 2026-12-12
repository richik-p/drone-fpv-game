"""The tests need the demo data: reference flights from the game's own simulator and a small learning dataset.

    npm run learn:demo                 (writes ./dataset-demo)
    python -m pytest python/tests

or point STICKTIME_DEMO at a folder made by `node tools/learn-demo.mjs --out <folder>`.
"""

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))


@pytest.fixture(scope="session")
def demo() -> Path:
    folder = Path(os.environ.get("STICKTIME_DEMO", ROOT / "dataset-demo"))
    if not (folder / "parity" / "manifest.json").exists() or not (folder / "learn" / "index.csv").exists():
        pytest.skip(f"no demo data in {folder}: run `npm run learn:demo` first")
    return folder
