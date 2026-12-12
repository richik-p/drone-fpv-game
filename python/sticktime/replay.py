"""How long do recorded commands stay on the recorded path when flown in MuJoCo?

    python -m sticktime.replay dataset/learn [--seconds 2] [--every 3] [--mass 1.1] [--thrust 0.95] ...

A quadrotor is unstable, so commands played back into a model that is even
slightly different part from the recording. This measures how fast. Windows
are taken through each flight, in free air only. For each, MuJoCo is put into
the recorded state (position, attitude, velocities, rotor speeds, battery) and
then given the recorded commands and nothing else; the distance from the
recorded path is noted after 0.5, 1 and 2 seconds.

With the model unchanged this is a check of the tables themselves: at 1000
rows a second the commands are complete and the drift is tiny; at 100 rows a
second each command is held for ten ticks, and what is lost shows.
With `--mass`, `--thrust`, `--drag`, `--lag` the aircraft is changed first,
which shows how sensitive open-loop playback is to the model being wrong.

The inner loop has memory (its integrators and filters). It is carried along
the recording by showing it the recorded turn rates and commands, so each
window starts with the loop in the state it was in.
"""

from __future__ import annotations

import argparse
import copy
import dataclasses
import sys
from pathlib import Path

import numpy as np

from .aircraft import Aircraft
from .dataset import Dataset, Episode
from .mj import MjQuad


def vary(ac: Aircraft, mass: float = 1.0, thrust: float = 1.0, drag: float = 1.0, lag: float = 1.0) -> Aircraft:
    """The aircraft with some of its numbers scaled. The flight controller's gains are left as they were tuned."""
    return dataclasses.replace(
        ac,
        mass=ac.mass * mass,
        inertia=tuple(v * mass for v in ac.inertia),
        max_thrust=ac.max_thrust * thrust,
        drag_area=tuple(v * drag for v in ac.drag_area),
        rotor_drag=ac.rotor_drag * drag,
        motor_tau_up=ac.motor_tau_up * lag,
        motor_tau_down=ac.motor_tau_down * lag,
    )


def windows(ep: Episode, quad: MjQuad, seconds: float, every: float, min_agl: float = 1.5):
    """Yield (start row, drift at each later row) for windows through an episode."""
    rate = ep.flight.rate
    hold = 1000 // rate
    n = int(seconds * rate)
    step = max(1, int(every * rate))
    c = ep.flight.dataset.columns
    rows = ep.rows
    free = ep.free_air & (ep.col("armed") > 0.5) & (ep.col("agl") > min_agl)
    # A loop of its own for following the recording: the aircraft's loop is reset with the aircraft.
    loop = copy.deepcopy(quad.loop)
    loop.reset(airmode=False)
    carried = 0  # the row the loop has been carried up to
    for start in range(1, len(rows) - n, step):
        # Carry the loop to the start of the window on the recording itself. The command of a row was
        # worked out from the turn rate of the row before it.
        while carried < start:
            carried += 1
            r = rows[carried]
            gyro = rows[carried - 1][c["wx"] : c["wx"] + 3]
            armed = r[c["armed"]] > 0.5
            for _ in range(hold):
                loop.step(quad.tick, r[c["sp_wx"] : c["sp_wx"] + 3], r[c["thr"]], gyro, armed, smoothed=True)
        if not free[start : start + n + 1].all():
            continue
        r0 = rows[start]
        quad.reset(pos=r0[c["px"] : c["px"] + 3], quat=r0[c["qw"] : c["qw"] + 4], vel=r0[c["vx"] : c["vx"] + 3], w=r0[c["wx"] : c["wx"] + 3], rotors=r0[c["rotor1"] : c["rotor1"] + 4], used_mah=r0[c["used_mah"]], volts=r0[c["volts"]])
        quad.loop = copy.deepcopy(loop)
        quad.set_load(max(0.0, float(r0[c["mass"]]) - ep.flight.aircraft.mass))
        drift = np.zeros(n + 1)
        for k in range(1, n + 1):
            r = rows[start + k]
            wind = rows[start + k - 1][c["wind_x"] : c["wind_x"] + 3]
            for _ in range(hold):
                quad.step(r[c["sp_wx"] : c["sp_wx"] + 3], r[c["thr"]], wind, smoothed=True)
            drift[k] = np.linalg.norm(quad.pos - r[c["px"] : c["px"] + 3])
        yield start, drift


def measure(ds: Dataset, seconds: float = 2.0, every: float = 3.0, limit: int | None = None, **scale):
    """Drift (m) after 0.5 s, 1 s and `seconds`, one row per window, over the dataset."""
    out = []
    for flight in ds.flights()[:limit]:
        ac = vary(flight.aircraft, **scale) if scale else flight.aircraft
        # The loop keeps the gains it was tuned with; only the aircraft under it changes.
        ac.controller = flight.aircraft.controller
        quad = MjQuad(ac, ground=False)
        quad.height_fn = None
        for ep in flight.episodes():
            agl = ep.col("agl")
            pz = ep.col("pz")
            # Height above the ground, for ground effect: the recorded one, by position along the window.
            ground = float(np.median(pz - agl))
            quad.height_fn = lambda x, y, g=ground: g
            rate = flight.rate
            for _, drift in windows(ep, quad, seconds, every):
                out.append([drift[min(len(drift) - 1, int(0.5 * rate))], drift[min(len(drift) - 1, rate)], drift[-1]])
    return np.array(out).reshape(-1, 3)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dataset", type=Path)
    ap.add_argument("--seconds", type=float, default=2.0, help="length of each window")
    ap.add_argument("--every", type=float, default=3.0, help="a window starts this often through each flight")
    ap.add_argument("--limit", type=int, help="only the first so many flights")
    for name in ("mass", "thrust", "drag", "lag"):
        ap.add_argument(f"--{name}", type=float, default=1.0, help=f"scale the aircraft's {name} by this")
    args = ap.parse_args(argv)
    ds = Dataset(args.dataset)
    scale = {k: getattr(args, k) for k in ("mass", "thrust", "drag", "lag") if getattr(args, k) != 1.0}
    d = measure(ds, args.seconds, args.every, args.limit, **scale)
    if len(d) == 0:
        print("No window of free flight that long in this dataset.")
        return 1
    what = "the aircraft as recorded" if not scale else "the aircraft with " + ", ".join(f"{k} x {v}" for k, v in scale.items())
    print(f"{len(d)} windows of {args.seconds} s from {len(ds)} flights, {what}")
    print(f"{'drift after':>14} {'median':>10} {'9 in 10 under':>14} {'worst':>10}")
    for label, col in (("0.5 s", 0), ("1 s", 1), (f"{args.seconds:g} s", 2)):
        v = d[:, col]
        print(f"{label:>14} {np.median(v):9.4f} m {np.percentile(v, 90):12.4f} m {v.max():8.4f} m")
    return 0


if __name__ == "__main__":
    sys.exit(main())
