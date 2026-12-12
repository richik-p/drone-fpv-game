"""A Gymnasium environment: the game's aircraft in MuJoCo, flying a course of points.

    from sticktime import aircraft, env
    e = env.CourseEnv(aircraft.load("dataset/learn/aircraft/freestyle5.json"), goals=[(0, 30, 3), (20, 40, 4)])
    obs, info = e.reset(seed=0)
    obs, reward, terminated, truncated, info = e.step(e.action_space.sample())

or, from an exported flight, its task and the states people reached in it:

    e = env.from_flight(flight, start_states=True)

The command is what a learned policy usually gives a quadrotor: a collective
thrust and a turn rate about each body axis, here as four numbers in -1..1.
`observe` and `action_of` are also used to turn recorded flights into
(observation, action) pairs (`pack.py`), so a policy trained on the flights
sees in the environment exactly what it saw in the data.
"""

from __future__ import annotations

import math

import gymnasium as gym
import numpy as np

from . import frames
from .aircraft import Aircraft
from .mj import MjQuad
from .model import Effects

OBS_NAMES = (
    ["goal_ahead", "goal_left", "goal_up", "next_ahead", "next_left", "next_up"]
    + ["v_ahead", "v_left", "v_up", "down_x", "down_y", "down_z", "w_x", "w_y", "w_z", "agl"]
    + ["last_thrust", "last_wx", "last_wy", "last_wz"]
)
#: Distances in the observation are divided by this (m), speeds by V_SCALE (m/s), turn rates by W_SCALE (rad/s).
D_SCALE = 20.0
V_SCALE = 10.0
W_SCALE = 6.0


def observe(pos, quat, vel, w, goal, next_goal, agl, last_action) -> np.ndarray:
    """The observation for a state. `goal` and `next_goal` are points in the world; either may be None."""
    r = frames.quat_to_matrix(quat)
    rt = r.T
    g = rt @ (np.asarray(goal) - pos) / D_SCALE if goal is not None else np.zeros(3)
    n = rt @ (np.asarray(next_goal) - pos) / D_SCALE if next_goal is not None else g
    return np.concatenate([np.clip(g, -5, 5), np.clip(n, -5, 5), rt @ vel / V_SCALE, -r[2, :], np.asarray(w) / W_SCALE, [min(agl, 50.0) / D_SCALE], last_action]).astype(np.float32)


def limits(ac: Aircraft) -> tuple[float, np.ndarray]:
    """The most thrust (m/s^2) and turn rate (rad/s about x, y, z) an action can ask for."""
    return ac.rotors * ac.max_thrust / ac.mass, np.asarray(ac.limits.get("rate", [12.0, 12.0, 12.0]), dtype=float)


def action_of(ac: Aircraft, thrust: float, rate) -> np.ndarray:
    """A thrust (m/s^2) and body rates (rad/s) as an action in -1..1."""
    t_max, r_max = limits(ac)
    return np.clip(np.concatenate([[2 * thrust / t_max - 1], np.asarray(rate) / r_max]), -1, 1).astype(np.float32)


def command_of(ac: Aircraft, action) -> tuple[float, np.ndarray]:
    t_max, r_max = limits(ac)
    a = np.clip(np.asarray(action, dtype=float), -1, 1)
    return (a[0] + 1) / 2 * t_max, a[1:4] * r_max


class CourseEnv(gym.Env):
    """Fly through points in order. Reward is progress toward the next one."""

    metadata = {"render_modes": []}

    def __init__(
        self,
        ac: Aircraft,
        goals,
        radius: float | list[float] = 3.0,
        task: dict | None = None,
        terrain: np.ndarray | None = None,
        spawn=None,
        start_states: list[dict] | None = None,
        control_hz: int = 100,
        seconds: float = 60.0,
        effects: Effects | None = None,
        randomize: dict | None = None,
    ):
        self.ac = ac
        self.goals = [np.asarray(g, dtype=float) for g in goals]
        self.radius = [float(radius)] * len(self.goals) if np.isscalar(radius) else [float(r) for r in radius]
        self.control_hz = control_hz
        self.hold = 1000 // control_hz
        self.limit = int(seconds * control_hz)
        self.start_states = start_states
        self.randomize = randomize or {}
        self.quad = MjQuad(ac, effects=effects, task=task, terrain=terrain, input_rate_hz=control_hz)
        if spawn is None:
            spawn = (task["spawn"]["pos"], task["spawn"]["yaw"]) if task else ((0.0, 0.0, 0.0), 0.0)
        self.spawn = (np.asarray(spawn[0], dtype=float), float(spawn[1]))
        self.observation_space = gym.spaces.Box(-np.inf, np.inf, (len(OBS_NAMES),), np.float32)
        self.action_space = gym.spaces.Box(-1.0, 1.0, (4,), np.float32)
        self.wind = np.zeros(3)
        self._base = (ac.mass, ac.max_thrust, ac.drag_area, ac.rotor_drag)

    # ----- helpers

    def _obs(self) -> np.ndarray:
        q = self.quad
        g = self.goals[self.at] if self.at < len(self.goals) else None
        n = self.goals[self.at + 1] if self.at + 1 < len(self.goals) else None
        agl = q.pos[2] - q.ground_height(q.pos[0], q.pos[1])
        return observe(q.pos, q.quat, q.vel, q.w, g, n, agl, self.last)

    def _dist(self) -> float:
        return float(np.linalg.norm(self.goals[self.at] - self.quad.pos)) if self.at < len(self.goals) else 0.0

    # ----- gym

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        q = self.quad
        ac = self.ac
        # Vary the aircraft between episodes, if asked: each number scaled by a factor drawn from its range.
        mass, thrust, drag, rotor_drag = self._base
        scale = {k: float(self.np_random.uniform(*v)) for k, v in self.randomize.items()}
        ac.mass = mass * scale.get("mass", 1.0)
        ac.max_thrust = thrust * scale.get("thrust", 1.0)
        ac.drag_area = tuple(v * scale.get("drag", 1.0) for v in drag)
        ac.rotor_drag = rotor_drag * scale.get("drag", 1.0)
        q.set_load(0.0)

        self.at = 0
        self.last = action_of(ac, ac.gravity, (0.0, 0.0, 0.0))
        if self.start_states and (options or {}).get("from_pad") is not True:
            s = self.start_states[int(self.np_random.integers(len(self.start_states)))]
            q.reset(pos=s["pos"], quat=s["quat"], vel=s["vel"], w=s["w"], rotors=s.get("rotors"), used_mah=s.get("used_mah", 0.0))
            self.at = int(s.get("goal", 0))
        else:
            pos, yaw = self.spawn
            ground = q.ground_height(pos[0], pos[1])
            quat = (math.cos(yaw / 2), 0.0, 0.0, math.sin(yaw / 2))
            # In a hover a metre and a half up: taking off is a separate skill from flying a course.
            q.reset(pos=(pos[0], pos[1], ground + 1.5), quat=quat, rotors=np.full(ac.rotors, ac.hover_omega))
        self.steps = 0
        self.prev = self._dist()
        return self._obs(), {"goal": self.at}

    def step(self, action):
        q = self.quad
        thrust, rate = command_of(self.ac, action)
        thr = self.ac.throttle_for(thrust, q.mass)
        touched = False
        for _ in range(self.hold):
            q.step(rate, thr, self.wind)
            touched = touched or q.touching
        self.last = np.clip(np.asarray(action, dtype=np.float32), -1, 1)
        self.steps += 1

        reward = 0.0
        terminated = False
        info = {"goal": self.at, "passed": False}
        if self.at < len(self.goals):
            d = self._dist()
            reward += self.prev - d
            if d < self.radius[self.at]:
                self.at += 1
                reward += 5.0
                info["passed"] = True
                d = self._dist()
            self.prev = d
        reward -= 0.0005 * float(np.sum(rate * rate))
        up = frames.quat_to_matrix(q.quat)[2, 2]
        speed = float(np.linalg.norm(q.vel))
        far = self.at < len(self.goals) and self.prev > 250.0
        if touched and (speed > 2.5 or up < 0.5) or far or not np.isfinite(q.pos).all():
            reward -= 10.0
            terminated = True
            info["crashed"] = True
        elif self.at >= len(self.goals):
            terminated = True
            info["finished"] = True
        info["goal"] = self.at
        truncated = not terminated and self.steps >= self.limit
        return self._obs(), reward, terminated, truncated, info


def course_of(task: dict) -> tuple[list, list]:
    """The points of a task to fly through, in order, and how close counts: its checkpoints, or its gates."""
    goals, radius = [], []
    for g in task.get("goals", []):
        if g["type"] == "checkpoint":
            goals.append(g["pos"])
            radius.append(g["radius"])
        elif g["type"] == "gate":
            goals.append(g["pos"])
            radius.append(min(g["width"], g["height"]) / 2)
    return goals, radius


def start_states_of(flights, goals, min_agl: float = 1.5, every: float = 1.0) -> list[dict]:
    """States people reached while flying a course, to begin episodes from: one a second, in free air, with the goal they were then flying to."""
    out = []
    goals = [np.asarray(g, dtype=float) for g in goals]
    for flight in flights:
        for ep in flight.episodes():
            ok = ep.free_air & (ep.col("armed") > 0.5) & (ep.col("agl") > min_agl)
            goal_xyz = ep.cols("goal_x", 3)
            for i in range(0, len(ep), max(1, int(every * flight.rate))):
                if not ok[i] or np.isnan(goal_xyz[i, 0]):
                    continue
                d = [np.linalg.norm(goal_xyz[i] - g) for g in goals]
                k = int(np.argmin(d))
                if d[k] > 0.5:
                    continue  # the pilot was on a part of the task that is not on this course
                out.append({"pos": ep.pos[i].copy(), "quat": ep.quat[i].copy(), "vel": ep.vel[i].copy(), "w": ep.w[i].copy(), "rotors": ep.rotors[i].copy(), "used_mah": float(ep.col("used_mah")[i]), "goal": k})
    return out


def from_flight(flight, start_states: bool = False, flights=None, **kwargs) -> CourseEnv:
    """The environment for a recorded flight's task, on its aircraft. With `start_states`, episodes begin where pilots were (from `flights`, or this one)."""
    goals, radius = course_of(flight.task)
    if not goals:
        raise ValueError(f"the task of flight {flight.id} has no course of points to fly")
    starts = start_states_of(flights or [flight], goals) if start_states else None
    return CourseEnv(flight.aircraft, goals, radius, task=flight.task, terrain=flight.terrain, start_states=starts, **kwargs)
