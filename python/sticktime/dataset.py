"""Read the `learn` folder of an exported dataset.

    ds = Dataset("dataset/learn")
    for flight in ds.flights():
        for ep in flight.episodes():
            ep.col("px"), ep.state, ep.command ...

A flight is one table; an episode is a stretch of it with no gap and one
drone. Columns are looked up by name, so nothing here depends on their order.
"""

from __future__ import annotations

import csv
import json
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path

import numpy as np

from . import aircraft as aircraft_mod


@dataclass
class Episode:
    flight: "Flight"
    index: int
    rows: np.ndarray
    end: str

    def col(self, name: str) -> np.ndarray:
        return self.rows[:, self.flight.dataset.columns[name]]

    def cols(self, first: str, n: int) -> np.ndarray:
        c = self.flight.dataset.columns[first]
        return self.rows[:, c : c + n]

    @property
    def t(self) -> np.ndarray:
        return self.col("t")

    @property
    def pos(self) -> np.ndarray:
        return self.cols("px", 3)

    @property
    def quat(self) -> np.ndarray:
        return self.cols("qw", 4)

    @property
    def vel(self) -> np.ndarray:
        return self.cols("vx", 3)

    @property
    def w(self) -> np.ndarray:
        return self.cols("wx", 3)

    @property
    def rotors(self) -> np.ndarray:
        return self.cols("rotor1", 4)

    @property
    def command(self) -> np.ndarray:
        """Collective thrust (m/s^2) and body rates (rad/s) asked for in the tick that ended at each row."""
        return self.cols("act_thrust", 4)

    @property
    def free_air(self) -> np.ndarray:
        return self.col("free_air") > 0.5

    def __len__(self) -> int:
        return len(self.rows)


class Flight:
    def __init__(self, dataset: "Dataset", meta: dict):
        self.dataset = dataset
        self.meta = meta
        self.id = meta["id"]
        self.rate = int(meta["rate"])

    @cached_property
    def table(self) -> np.ndarray:
        return np.load(self.dataset.root / self.meta["file"])

    @cached_property
    def aircraft(self):
        return aircraft_mod.load(self.dataset.root / self.meta["aircraft"])

    @cached_property
    def task(self) -> dict | None:
        f = self.meta.get("task_file")
        return json.loads((self.dataset.root / f).read_text()) if f else None

    @cached_property
    def terrain(self) -> np.ndarray | None:
        t = self.task
        return np.load(self.dataset.root / "tasks" / t["terrain"]["file"]) if t else None

    def episodes(self) -> list[Episode]:
        out = []
        for e in self.dataset.episode_rows.get(self.id, []):
            out.append(Episode(self, int(e["episode"]), self.table[int(e["row_from"]) : int(e["row_to"])], e["end"]))
        return out

    @property
    def skilled(self) -> bool:
        """Flown in rate mode on a gamepad or a radio: the flights to copy commands from."""
        return self.meta.get("mode") == "acro" and self.meta.get("input") in ("gamepad", "radio")


class Dataset:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        if (self.root / "learn").is_dir() and not (self.root / "columns.json").exists():
            self.root = self.root / "learn"
        cols = json.loads((self.root / "columns.json").read_text())
        self.column_info = cols
        self.columns = {c["name"]: i for i, c in enumerate(cols)}
        with open(self.root / "index.csv", newline="", encoding="utf-8") as f:
            self.index = list(csv.DictReader(f))
        self.episode_rows: dict[str, list[dict]] = {}
        with open(self.root / "episodes.csv", newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                self.episode_rows.setdefault(row["id"], []).append(row)

    def flights(self, **where) -> list[Flight]:
        """All flights, or those whose index row has these values, e.g. flights(task="basic", assist="acro")."""
        return [Flight(self, m) for m in self.index if all(str(m.get(k)) == str(v) for k, v in where.items())]

    def __len__(self) -> int:
        return len(self.index)
