"""Fly recorded paths in MuJoCo with a tracking controller, and keep the commands it needed.

    python -m sticktime.track dataset/learn --out dataset/relabelled [--mass 1.15] [--thrust 0.9] [--drag 1.3] [--lag 1.5]

Recorded commands only fit the aircraft they were flown on (see `replay.py`).
A recorded *path* fits any aircraft that is able to fly it. Here a controller
follows each recorded path on an aircraft that may differ from the recorded
one, and what is written out is the state of that aircraft and the thrust and
body rates it was given: commands that are right for it. Stretches it could
not stay on are marked, since they are the ones that aircraft cannot fly.

The controller is the usual one for this job: position and velocity errors
make a wanted acceleration, the wanted acceleration fixes where the thrust
axis must point, the attitude error makes the body rates, and the recorded
acceleration and turn rates are fed forward. It gives a collective thrust and
body rates, the same form of command a policy gives.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from pathlib import Path

import numpy as np

from . import frames
from .aircraft import Aircraft
from .dataset import Dataset, Episode
from .mj import MjQuad
from .replay import vary

#: Further than this from the recorded path and the aircraft is not flying the recorded flight any more (m).
LOST = 1.0


class Tracker:
    """Position error to thrust and body rates."""

    def __init__(self, ac: Aircraft, kp: float = 9.0, kv: float = 5.0, k_att: float = 11.0, k_yaw: float = 5.0):
        self.ac = ac
        self.kp = kp
        self.kv = kv
        self.k_att = k_att
        self.k_yaw = k_yaw
        self.max_thrust = ac.rotors * ac.max_thrust / ac.mass
        self.max_rate = float(ac.limits.get("rate", [12.0])[0])

    def command(self, pos, vel, quat, p_ref, v_ref, a_ref, yaw_ref, w_ref=(0.0, 0.0, 0.0)):
        """Thrust (m/s^2) and body rates (rad/s) to follow the reference from this state."""
        g = self.ac.gravity
        f = np.asarray(a_ref) + self.kp * (np.asarray(p_ref) - pos) + self.kv * (np.asarray(v_ref) - vel)
        f[2] += g
        # Never ask to be pushed down harder than falling: the rotors only push one way.
        if f[2] < 0.15 * g:
            f[2] = 0.15 * g
        r = frames.quat_to_matrix(quat)
        thrust = float(np.clip(f @ r[:, 2], 0.0, self.max_thrust))
        z_d = f / np.linalg.norm(f)
        x_c = np.array([math.cos(yaw_ref), math.sin(yaw_ref), 0.0])
        y_d = np.cross(z_d, x_c)
        n = np.linalg.norm(y_d)
        y_d = y_d / n if n > 1e-6 else r[:, 1]
        x_d = np.cross(y_d, z_d)
        r_d = np.stack([x_d, y_d, z_d], axis=1)
        # The turn that takes the body to where it should be, in the body's own axes.
        e = r.T @ r_d
        ang = math.acos(max(-1.0, min(1.0, (np.trace(e) - 1) / 2)))
        axis = np.array([e[2, 1] - e[1, 2], e[0, 2] - e[2, 0], e[1, 0] - e[0, 1]])
        s = np.linalg.norm(axis)
        err = axis / s * ang if s > 1e-9 else np.zeros(3)
        rate = np.array([self.k_att * err[0], self.k_att * err[1], self.k_yaw * err[2]]) + np.asarray(w_ref)
        return thrust, np.clip(rate, -self.max_rate, self.max_rate)


def stretches(ep: Episode, min_seconds: float = 2.0, min_agl: float = 1.0):
    """Runs of rows in free air, armed and off the ground, long enough to be worth flying."""
    ok = ep.free_air & (ep.col("armed") > 0.5) & (ep.col("agl") > min_agl)
    out = []
    start = None
    for i, v in enumerate(ok):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start >= min_seconds * ep.flight.rate:
                out.append((start, i))
            start = None
    if start is not None and len(ok) - start >= min_seconds * ep.flight.rate:
        out.append((start, len(ok)))
    return out


def follow(ep: Episode, a: int, b: int, quad: MjQuad, tracker: Tracker):
    """Fly rows a..b of an episode.

    Returns the table of what MuJoCo did, in the dataset's columns with one more
    at the end (the distance from the recorded path at that row, m), and whether
    the aircraft touched something, which ends the stretch.
    """
    c = ep.flight.dataset.columns
    rate = ep.flight.rate
    hold = 1000 // rate
    rows = ep.rows
    ref_p = ep.pos[a:b]
    ref_v = ep.vel[a:b]
    ref_w = ep.w[a:b]
    ref_yaw = frames.yaw_of(ep.quat[a:b])
    # Acceleration of the recorded flight, lightly smoothed: it was written as 32-bit numbers.
    acc = np.gradient(ref_v, 1.0 / rate, axis=0)
    k = np.ones(5) / 5
    acc = np.stack([np.convolve(np.pad(acc[:, i], 2, mode="edge"), k, mode="valid") for i in range(3)], axis=1)

    r0 = rows[a]
    quad.reset(pos=r0[c["px"] : c["px"] + 3], quat=r0[c["qw"] : c["qw"] + 4], vel=r0[c["vx"] : c["vx"] + 3], w=r0[c["wx"] : c["wx"] + 3], rotors=np.full(quad.ac.rotors, quad.ac.hover_omega), used_mah=r0[c["used_mah"]])
    out = np.zeros((b - a, rows.shape[1] + 1), dtype=np.float32)
    out[:, :-1] = rows[a:b]
    err = np.zeros(b - a)
    wind_c = c["wind_x"]
    for i in range(1, b - a):
        thrust, rate_cmd = tracker.command(quad.pos, quad.vel, quad.quat, ref_p[i], ref_v[i], acc[i], ref_yaw[i], ref_w[i])
        thr = quad.ac.throttle_for(thrust, quad.mass)
        wind = rows[a + i - 1][wind_c : wind_c + 3]
        for _ in range(hold):
            quad.step(rate_cmd, thr, wind)
        o = out[i]
        o[c["px"] : c["px"] + 3] = quad.pos
        o[c["qw"] : c["qw"] + 4] = quad.quat
        o[c["vx"] : c["vx"] + 3] = quad.vel
        o[c["wx"] : c["wx"] + 3] = quad.w
        o[c["rotor1"] : c["rotor1"] + 4] = quad.power.omega
        o[c["volts"]] = quad.power.battery.voltage
        o[c["used_mah"]] = quad.power.battery.used_mah
        o[c["mass"]] = quad.mass
        o[c["act_thrust"]] = thrust
        o[c["act_wx"] : c["act_wx"] + 3] = rate_cmd
        o[c["thr_req"]] = thr
        o[c["sp_thrust"]] = quad.ac.collective(quad.loop.throttle_out, quad.mass)
        o[c["sp_wx"] : c["sp_wx"] + 3] = quad.loop.setpoint
        o[c["thr"]] = quad.loop.throttle_out
        o[c["m1"] : c["m1"] + 4] = quad.loop.motor_out
        # The goal has not moved; how it looks from the drone has.
        goal = o[c["goal_x"] : c["goal_x"] + 3]
        if not np.isnan(goal[0]):
            o[c["goal_bx"] : c["goal_bx"] + 3] = frames.quat_to_matrix(quad.quat).T @ (goal - quad.pos)
        # The sticks were the pilot's, on another aircraft: they do not belong to this flight.
        o[c["a_roll"] : c["a_roll"] + 4] = np.nan
        err[i] = np.linalg.norm(quad.pos - ref_p[i])
        o[-1] = err[i]
        if quad.touching:
            return out[: i + 1], True
    return out, False


def relabel(ds: Dataset, out: Path | None, limit: int | None = None, **scale):
    """Follow every stretch of free flight in the dataset. Returns one summary row per stretch."""
    rows = []
    if out is not None:
        (out / "flights").mkdir(parents=True, exist_ok=True)
    for flight in ds.flights()[:limit]:
        ac = vary(flight.aircraft, **scale) if scale else flight.aircraft
        quad = MjQuad(ac, task=flight.task, terrain=flight.terrain, input_rate_hz=flight.rate)
        tracker = Tracker(ac)
        for ep in flight.episodes():
            for a, b in stretches(ep):
                table, touched = follow(ep, a, b, quad, tracker)
                err = table[:, -1]
                name = f"{flight.id}-{ep.index}-{a}.npy"
                if out is not None:
                    np.save(out / "flights" / name, table)
                rows.append({
                    "id": flight.id, "episode": ep.index, "row_from": a, "row_to": a + len(table), "file": f"flights/{name}", "seconds": len(table) / flight.rate,
                    "of_seconds": (b - a) / flight.rate,
                    "error_median_m": float(np.median(err)),
                    "error_p95_m": float(np.percentile(err, 95)),
                    "error_max_m": float(err.max()),
                    "seconds_off_path": float((err > LOST).sum() / flight.rate),
                    "ended": "touched something" if touched else "end of the stretch",
                    "top_speed": float(np.linalg.norm(ep.vel[a:b], axis=1).max()),
                })
    if out is not None and rows:
        with open(out / "index.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
        cols = list(ds.column_info) + [{"name": "track_err", "unit": "m", "what": f"distance from the recorded path at this row; beyond {LOST} m this aircraft was not flying the recorded flight"}]
        (out / "columns.json").write_text(json.dumps(cols, indent=2) + "\n")
        (out / "README.md").write_text(_sheet(ds, scale))
    return rows


def _sheet(ds: Dataset, scale: dict) -> str:
    what = "the recorded aircraft" if not scale else "the recorded aircraft with " + ", ".join(f"{k} x {v}" for k, v in scale.items())
    return f"""# Relabelled flights

Made by `python -m sticktime.track` from `{ds.root}`.

Each table is one stretch of free flight from the learning tables, flown again
in MuJoCo by a tracking controller on {what}. The state columns are what that
aircraft did; `act_thrust, act_wx, act_wy, act_wz` are the commands it was
given, which are right for that aircraft; the last column, `track_err`, is how
far it was from the recorded path. The goal columns are the recorded flight's.
The pilot's sticks are blank: they belong to another aircraft.

These are a controller's commands along a pilot's path, not the pilot's
commands. `index.csv` says how well each stretch was followed.
"""


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dataset", type=Path)
    ap.add_argument("--out", type=Path, help="write the relabelled tables here (not inside the repository: it is pilots' data)")
    ap.add_argument("--limit", type=int, help="only the first so many flights")
    for name in ("mass", "thrust", "drag", "lag"):
        ap.add_argument(f"--{name}", type=float, default=1.0, help=f"scale the aircraft's {name} by this")
    args = ap.parse_args(argv)
    ds = Dataset(args.dataset)
    scale = {k: getattr(args, k) for k in ("mass", "thrust", "drag", "lag") if getattr(args, k) != 1.0}
    rows = relabel(ds, args.out, args.limit, **scale)
    if not rows:
        print("No stretch of free flight long enough to follow in this dataset.")
        return 1
    what = "the aircraft as recorded" if not scale else "an aircraft with " + ", ".join(f"{k} x {v}" for k, v in scale.items())
    total = sum(r["of_seconds"] for r in rows)
    flown = sum(r["seconds"] for r in rows)
    off = sum(r["seconds_off_path"] for r in rows)
    print(f"{len(rows)} stretches, {total:.0f} s of recorded flight, followed in MuJoCo on {what}")
    print(f"  flown: {flown:.0f} s; more than {LOST:g} m from the recorded path for {off:.1f} s of that")
    print(f"  distance from the recorded path: median {np.median([r['error_median_m'] for r in rows]):.3f} m, 95th percentile {np.median([r['error_p95_m'] for r in rows]):.3f} m, worst {max(r['error_max_m'] for r in rows):.3f} m")
    for r in rows:
        if r["ended"] != "end of the stretch":
            print(f"  {r['id']} from row {r['row_from']}: {r['ended']} after {r['seconds']:.1f} s of {r['of_seconds']:.1f} s")
    if args.out:
        print(f"  wrote {args.out}: one table per stretch in the learning columns, with the commands this aircraft needed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
