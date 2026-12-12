"""Fly the game's reference flights in MuJoCo and say how far apart the two end up.

    python -m sticktime.parity dataset-demo/parity

The reference flights are made by `npm run learn:demo`: stick scripts flown in
the game's own simulator, every tick written in double precision. Each is
flown here three ways from the same start:

  motors   the same motor commands, tick for tick. Tests the motors, the air
           and the rigid body: everything but the flight controller.
  command  the same rate and throttle commands, through this package's copy of
           the inner loop. This is how a policy would fly it.
  plain    as `command`, with the force model cut down to thrust = k w^2 behind
           a motor lag, at the battery's voltage: no drag, no loss of thrust
           with airspeed, no ground effect, no wake. What a simulator built
           from the aircraft's basic numbers alone would do, and so a measure
           of what those effects are worth.

A case whose flight meets its own wake has random buffeting in it. The random
numbers are the game's, in the game's order, so those agree too.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

from . import aircraft, frames
from .mj import MjQuad
from .model import Effects

#: Free flight must agree with the game to within this (m, and rad) over a whole reference flight.
TOLERANCE_M = 1e-4
TOLERANCE_RAD = 1e-4


def fly(case: dict, ref: np.ndarray, cols: dict, ac, how: str):
    """Fly one reference flight. Returns the position error (m) and attitude error (rad) at every tick."""
    plain = how == "plain"
    q = MjQuad(ac, effects=Effects.plain() if plain else Effects(), ground=True, smoothing_hz=case["smoothing_hz"])
    c = cols
    r0 = ref[0]
    q.reset(pos=r0[c["px"] : c["px"] + 3], quat=r0[c["qw"] : c["qw"] + 4], vel=r0[c["vx"] : c["vx"] + 3], w=r0[c["wx"] : c["wx"] + 3], rotors=None if not r0[c["rotor1"] : c["rotor1"] + 4].any() else r0[c["rotor1"] : c["rotor1"] + 4], used_mah=r0[c["used_mah"]], airmode=case["airmode"])
    n = len(ref) - 1
    pos_err = np.zeros(n + 1)
    att_err = np.zeros(n + 1)
    rotor_err = np.zeros(n + 1)
    touched = n + 1
    for k in range(1, n + 1):
        row = ref[k]
        wind = ref[k - 1][c["wind_x"] : c["wind_x"] + 3]
        if how == "motors":
            q.step_motors(row[c["m1"] : c["m1"] + 4], wind)
        else:
            q.step(row[c["act_wx"] : c["act_wx"] + 3], row[c["thr_req"]], wind)
        pos_err[k] = np.linalg.norm(q.pos - row[c["px"] : c["px"] + 3])
        att_err[k] = frames.quat_angle(q.quat, row[c["qw"] : c["qw"] + 4])
        rotor_err[k] = np.max(np.abs(np.array(q.power.omega) - row[c["rotor1"] : c["rotor1"] + 4]))
        if touched > n and (row[c["touching"]] > 0 or q.touching):
            touched = k
    return pos_err, att_err, rotor_err, touched


def report(folder: Path, only: str | None = None):
    manifest = json.loads((folder / "manifest.json").read_text())
    cols = {name: i for i, name in enumerate(manifest["columns"])}
    rows = []
    for case in manifest["cases"]:
        if only and only not in case["name"]:
            continue
        ac = aircraft.load(folder / case["aircraft"])
        ref = np.load(folder / case["file"])
        speed = float(np.max(np.linalg.norm(ref[:, cols["vx"] : cols["vx"] + 3], axis=1)))
        out = {"case": case["name"], "seconds": case["seconds"], "top_speed": speed, "wash": case["wash"]}
        for how in ("motors", "command", "plain"):
            pos, att, rot, touched = fly(case, ref, cols, ac, how)
            end = min(len(pos) - 1, touched - 1)
            at = lambda s: float(pos[min(end, int(s * 1000))])
            out[how] = {"pos_end": float(pos[end]), "pos_max": float(pos[: end + 1].max()), "att_max": float(att[: end + 1].max()), "rotor_max": float(rot[: end + 1].max()), "pos_05": at(0.5), "pos_1": at(1), "pos_2": at(2), "until": end / 1000}
        rows.append(out)
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", type=Path, help="the parity folder made by `npm run learn:demo`")
    ap.add_argument("--only", help="only cases whose name contains this")
    ap.add_argument("--json", type=Path, help="also write the numbers here")
    args = ap.parse_args(argv)
    rows = report(args.folder, args.only)
    print(f"{'case':28} {'s':>3} {'m/s':>5}   {'motors: pos / attitude':>24}   {'command: pos / attitude':>24}   {'plain model: off by, after 0.5 s / 1 s / 2 s / at the end':>58}")
    worst_m = 0.0
    worst_rad = 0.0
    for r in rows:
        m, c, p = r["motors"], r["command"], r["plain"]
        worst_m = max(worst_m, m["pos_max"], c["pos_max"])
        worst_rad = max(worst_rad, m["att_max"], c["att_max"])
        note = " (wake)" if r["wash"] else ""
        if m["until"] < r["seconds"] - 0.002:
            note += f" (touched down at {m['until']:.2f} s; compared until then)"
        print(f"{r['case']:28} {r['seconds']:3d} {r['top_speed']:5.1f}   {m['pos_max']:10.2e} m {np.degrees(m['att_max']):9.2e} deg   {c['pos_max']:10.2e} m {np.degrees(c['att_max']):9.2e} deg   {p['pos_05']:8.3f} m {p['pos_1']:8.3f} m {p['pos_2']:8.3f} m {p['pos_end']:9.2f} m{note}")
    ok = worst_m <= TOLERANCE_M and worst_rad <= TOLERANCE_RAD
    print(f"\nFull model against the game, worst over {len(rows)} flights: {worst_m:.2e} m and {np.degrees(worst_rad):.2e} degrees. {'PASS' if ok else 'FAIL'} (must be within {TOLERANCE_M} m and {np.degrees(TOLERANCE_RAD):.4f} degrees)")
    if args.json:
        args.json.write_text(json.dumps(rows, indent=1) + "\n")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
