"""Recorded flights in MuJoCo: replay, tracking, the environment, the pack."""

import numpy as np

from sticktime import env as env_mod
from sticktime import pack, replay, track
from sticktime.dataset import Dataset


def test_the_dataset_reads(demo):
    ds = Dataset(demo / "learn")
    assert len(ds) >= 3
    f = ds.flights(task="basic")[0]
    ep = f.episodes()[0]
    assert ep.pos.shape[1] == 3 and ep.quat.shape[1] == 4 and ep.command.shape[1] == 4
    assert np.allclose(np.linalg.norm(ep.quat, axis=1), 1, atol=1e-5)
    assert f.aircraft.mass > 0.3
    assert f.task["goals"] and f.terrain.shape == (f.task["terrain"]["rows"], f.task["terrain"]["columns"])
    # The ground under the recorded path is the ground the task file gives.
    from sticktime.mj import MjQuad

    q = MjQuad(f.aircraft, task=f.task, terrain=f.terrain)
    recorded = ep.col("pz") - ep.col("agl")
    mine = np.array([q.ground_height(x, y) for x, y in ep.pos[::50, :2]])
    assert np.max(np.abs(recorded[::50] - mine)) < 0.05


def test_recorded_commands_stay_on_the_path_only_for_the_recorded_aircraft(demo):
    ds = Dataset(demo / "learn")
    same = replay.measure(ds, seconds=1.0, every=8.0, limit=2)
    heavier = replay.measure(ds, seconds=1.0, every=8.0, limit=2, mass=1.1)
    assert len(same) > 5
    # At 100 rows a second each command is held for ten ticks: centimetres after a second, not more.
    assert np.median(same[:, 1]) < 0.06
    # Ten per cent heavier and the same commands are tens of centimetres out in a second.
    assert np.median(heavier[:, 1]) > 4 * np.median(same[:, 1])
    assert np.median(heavier[:, 1]) > 0.2


def test_a_recorded_path_can_be_followed_by_another_aircraft(demo, tmp_path):
    ds = Dataset(demo / "learn")
    rows = track.relabel(ds, tmp_path, limit=1, mass=1.2, thrust=0.9, drag=1.3, lag=1.5)
    assert rows
    for r in rows:
        assert r["ended"] == "end of the stretch"
        assert r["error_median_m"] < 0.25
        assert r["seconds_off_path"] < 1.0
    t = np.load(tmp_path / rows[0]["file"])
    c = ds.columns
    assert t.shape[1] == len(c) + 1
    # The commands are this aircraft's: about a g of thrust in level flight, and rates within its limits.
    assert 6 < np.median(t[100:, c["act_thrust"]]) < 16
    assert np.abs(t[:, c["act_wx"] : c["act_wx"] + 3]).max() <= 12.0
    # A heavier aircraft needs more throttle for the same path than the recorded one used.
    ep = ds.flights()[0].episodes()[0]
    a, b = rows[0]["row_from"], rows[0]["row_to"]
    assert np.median(t[100:, c["thr_req"]]) > np.median(ep.rows[a + 100 : b, c["thr_req"]])
    assert (tmp_path / "columns.json").exists() and (tmp_path / "index.csv").exists()


def test_the_environment_flies_and_can_start_where_pilots_were(demo):
    ds = Dataset(demo / "learn")
    flights = ds.flights(task="basic")
    e = env_mod.from_flight(flights[0], start_states=True, flights=flights)
    assert len(e.goals) == 5 and len(e.start_states) > 20
    obs, info = e.reset(seed=4)
    assert obs.shape == (len(env_mod.OBS_NAMES),) and np.isfinite(obs).all()
    # Started mid-course, moving, at the point the pilot was then flying to.
    assert np.linalg.norm(e.quad.vel) > 0.5 or info["goal"] > 0
    for _ in range(50):
        obs, reward, terminated, truncated, info = e.step(e.action_space.sample())
        assert np.isfinite(obs).all() and np.isfinite(reward)
        if terminated or truncated:
            break

    # A scripted pilot through the environment's own interface gets round the course from the pad.
    obs, info = e.reset(seed=5, options={"from_pad": True})
    pilot = track.Tracker(e.ac)
    q = e.quad
    passed = 0
    for _ in range(8000):
        d = e.goals[e.at] - q.pos
        dist = np.linalg.norm(d)
        thrust, rate = pilot.command(q.pos, q.vel, q.quat, q.pos, d / dist * min(6.0, dist * 1.2), (0, 0, 0), np.arctan2(d[1], d[0]))
        obs, reward, terminated, truncated, info = e.step(env_mod.action_of(e.ac, thrust, rate))
        passed += info["passed"]
        if terminated or truncated:
            break
    assert passed == 5 and info.get("finished")


def test_the_pack_is_what_the_environment_sees(demo):
    ds = Dataset(demo / "learn")
    arrays, used = pack.pack(ds, task="basic")
    n = len(arrays["observations"])
    assert n > 1000 and len(used) >= 1
    for k in ("actions", "next_observations", "rewards", "terminals", "timeouts", "episode"):
        assert len(arrays[k]) == n
    assert arrays["observations"].shape[1] == len(env_mod.OBS_NAMES)
    assert np.abs(arrays["actions"]).max() <= 1.0
    # Every stretch ends exactly once.
    ends = arrays["terminals"] + arrays["timeouts"]
    assert ends.sum() == arrays["episode"].max() + 1 and ends.max() == 1
    # Within a stretch, the next observation of one step is the observation of the next.
    same = arrays["episode"][1:] == arrays["episode"][:-1]
    assert np.allclose(arrays["next_observations"][:-1][same], arrays["observations"][1:][same])
    # The pilot was flying toward the point: over a stretch, progress adds up to more than nothing.
    assert arrays["rewards"].sum() > 50
    # The action a step records is the action the next step remembers.
    assert np.allclose(arrays["observations"][1:][same][:, -4:], arrays["actions"][:-1][same])
