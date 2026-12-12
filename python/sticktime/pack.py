"""Turn recorded flights into (observation, action) arrays for imitation and offline learning.

    python -m sticktime.pack dataset/learn --out dataset/pack.npz [--skilled] [--task basic]

The file holds flat arrays in the layout the D4RL datasets use:

    observations       [N, 20]   what `env.observe` gives for each recorded state
    actions            [N, 4]    the command that followed it, as `env.action_of` scales it
    next_observations  [N, 20]
    rewards            [N]       the environment's progress reward, recomputed from the recorded path
    terminals          [N]       1 on the last step of a stretch that ended in a crash
    timeouts           [N]       1 on the last step of a stretch that ended any other way
    episode            [N]       which stretch each step belongs to

Only flights whose task has a course of points are packed, and only the rows
where the pilot was flying to one of those points. Observations and actions
are made by the same code the environment uses, so a policy fitted to this
file can be put straight into `env.CourseEnv`.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

from . import env as env_mod
from .dataset import Dataset


def pack(ds: Dataset, skilled: bool = False, **where):
    obs, act, nxt, rew, term, tout, epi = [], [], [], [], [], [], []
    used = []
    n_ep = 0
    for flight in ds.flights(**where):
        if skilled and not flight.skilled:
            continue
        task = flight.task
        if not task:
            continue
        goals, radius = env_mod.course_of(task)
        if not goals:
            continue
        goals = [np.asarray(g, dtype=float) for g in goals]
        ac = flight.aircraft
        kept = 0
        for ep in flight.episodes():
            ok = ep.col("armed") > 0.5
            goal_xyz = ep.cols("goal_x", 3)
            cmd = ep.command
            agl = ep.col("agl")
            # The index of the course point each row was flying to, or -1.
            at = np.full(len(ep), -1)
            for i in range(len(ep)):
                if ok[i] and not np.isnan(goal_xyz[i, 0]):
                    d = [np.linalg.norm(goal_xyz[i] - g) for g in goals]
                    k = int(np.argmin(d))
                    if d[k] <= 0.5:
                        at[i] = k
            i = 0
            while i < len(ep) - 1:
                if at[i] < 0:
                    i += 1
                    continue
                j = i
                while j + 1 < len(ep) and at[j + 1] >= 0:
                    j += 1
                # Rows i..j are one stretch on the course. The command after row k is in row k + 1.
                if j - i >= 2:
                    last = env_mod.action_of(ac, ac.gravity, (0.0, 0.0, 0.0))
                    o_prev = None
                    for k in range(i, j):
                        g = goals[at[k]]
                        n = goals[at[k] + 1] if at[k] + 1 < len(goals) else None
                        o = env_mod.observe(ep.pos[k], ep.quat[k], ep.vel[k], ep.w[k], g, n, agl[k], last)
                        a = env_mod.action_of(ac, cmd[k + 1, 0], cmd[k + 1, 1:4])
                        if o_prev is not None:
                            nxt.append(o)
                        obs.append(o)
                        act.append(a)
                        passed = at[k + 1] > at[k]
                        progress = np.linalg.norm(g - ep.pos[k]) - np.linalg.norm(g - ep.pos[k + 1])
                        rew.append(progress + (5.0 if passed else 0.0) - 0.0005 * float(np.sum(cmd[k + 1, 1:4] ** 2)))
                        term.append(0)
                        tout.append(0)
                        epi.append(n_ep)
                        last = a
                        o_prev = o
                    g = goals[at[j]]
                    n = goals[at[j] + 1] if at[j] + 1 < len(goals) else None
                    nxt.append(env_mod.observe(ep.pos[j], ep.quat[j], ep.vel[j], ep.w[j], g, n, agl[j], last))
                    crashed = ep.col("crashed")[j] > 0.5 or (j + 1 < len(ep) and ep.col("crashed")[j + 1] > 0.5)
                    term[-1] = 1 if crashed else 0
                    tout[-1] = 0 if crashed else 1
                    n_ep += 1
                    kept += j - i
                i = j + 1
        if kept:
            used.append({"id": flight.id, "steps": kept, "pilot": flight.meta.get("pilot", ""), "assist": flight.meta.get("assist", ""), "input": flight.meta.get("input", ""), "task": flight.meta.get("task", "")})
    if not obs:
        return None, used
    arrays = {
        "observations": np.array(obs, dtype=np.float32),
        "actions": np.array(act, dtype=np.float32),
        "next_observations": np.array(nxt, dtype=np.float32),
        "rewards": np.array(rew, dtype=np.float32),
        "terminals": np.array(term, dtype=np.uint8),
        "timeouts": np.array(tout, dtype=np.uint8),
        "episode": np.array(epi, dtype=np.int32),
    }
    return arrays, used


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dataset", type=Path)
    ap.add_argument("--out", type=Path, required=True, help="the .npz file to write (keep it out of the repository: it is pilots' data)")
    ap.add_argument("--skilled", action="store_true", help="only flights in rate mode on a gamepad or a radio")
    ap.add_argument("--task", help="only this task")
    ap.add_argument("--assist", help="only this assist: easy, angle, limit or acro")
    args = ap.parse_args(argv)
    ds = Dataset(args.dataset)
    where = {k: v for k, v in (("task", args.task), ("assist", args.assist)) if v}
    arrays, used = pack(ds, args.skilled, **where)
    if arrays is None:
        print("Nothing to pack: no flight here passes the filter and has a course of points in its task.")
        return 1
    np.savez_compressed(args.out, **arrays)
    meta = {"observation": env_mod.OBS_NAMES, "action": ["thrust", "wx", "wy", "wz"], "scales": {"distance_m": env_mod.D_SCALE, "speed_m_s": env_mod.V_SCALE, "turn_rate_rad_s": env_mod.W_SCALE}, "note": "Actions are -1..1: thrust from nothing to all the rotors can give at rest, turn rates to the aircraft's limits (aircraft file, `limits`).", "flights": used}
    args.out.with_suffix(".json").write_text(json.dumps(meta, indent=1) + "\n")
    n = len(arrays["observations"])
    print(f"{n} steps in {int(arrays['episode'].max()) + 1} stretches from {len(used)} flights -> {args.out}")
    print(f"  ended in a crash: {int(arrays['terminals'].sum())}; otherwise: {int(arrays['timeouts'].sum())}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
