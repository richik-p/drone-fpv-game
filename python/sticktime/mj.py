"""The aircraft as a MuJoCo model.

MuJoCo is the rigid-body and contact engine. It does not know about
propellers: the thrust, drag and motor lag come from `model.Powertrain` (the
game's own force model) and are applied to the body each tick, which is how
quadrotors are usually put into a general physics engine. The engine then
integrates, with the same scheme and step as the game (semi-implicit Euler at
1 kHz), and resolves contact with the ground and anything solid in the task.

Contact is MuJoCo's, not the game's. In free air the two simulators agree to
many decimal places (see `parity.py`); on touching something they part.
"""

from __future__ import annotations

import math
from typing import Callable, Sequence

import mujoco
import numpy as np

from .aircraft import Aircraft
from .controller import RateLoop
from .model import Effects, Powertrain

TICK = 0.001


def mjcf(ac: Aircraft, task: dict | None = None, terrain: np.ndarray | None = None, ground: bool = True, tick: float = TICK) -> str:
    """The model as MJCF text. With a task, its solid boxes and capsules and its ground are in it."""
    ix, iy, iz = ac.inertia
    lines = [
        f'<mujoco model="sticktime-{ac.code}">',
        '  <compiler angle="radian"/>',
        f'  <option timestep="{tick}" gravity="0 0 {-ac.gravity}" integrator="Euler" density="0" viscosity="0"/>',
        '  <visual><global offwidth="1280" offheight="720"/></visual>',
        "  <asset>",
    ]
    hfield = None
    if task is not None and terrain is not None:
        t = task["terrain"]
        rows, cols = terrain.shape
        lo = float(terrain.min())
        hi = float(terrain.max())
        span = max(hi - lo, 1e-3)
        half_x = (cols - 1) * t["cell"] / 2
        half_y = (rows - 1) * t["cell"] / 2
        hfield = (t["origin"][0] + half_x, t["origin"][1] + half_y, lo, half_x, half_y, span)
        lines.append(f'    <hfield name="ground" nrow="{rows}" ncol="{cols}" size="{half_x} {half_y} {span} 1"/>')
    lines += ["  </asset>", "  <worldbody>"]
    if hfield is not None:
        cx, cy, lo, *_ = hfield
        lines.append(f'    <geom name="ground" type="hfield" hfield="ground" pos="{cx} {cy} {lo}" friction="0.7 0.005 0.0001"/>')
    elif ground:
        lines.append('    <geom name="ground" type="plane" size="0 0 1" friction="0.7 0.005 0.0001"/>')
    if task is not None:
        for k, b in enumerate(task.get("boxes", [])):
            x, y, z = b["pos"]
            hx, hy, hz = b["half"]
            lines.append(f'    <geom name="box{k}" type="box" pos="{x} {y} {z}" size="{hx} {hy} {hz}" euler="0 0 {b["yaw"]}"/>')
        for k, c in enumerate(task.get("capsules", [])):
            if c.get("soft"):
                continue  # foliage: the game slows a drone in it; nothing solid to hit
            a, b_ = c["a"], c["b"]
            if math.dist(a, b_) < 1e-6:
                lines.append(f'    <geom name="cap{k}" type="sphere" pos="{a[0]} {a[1]} {a[2]}" size="{c["radius"]}"/>')
            else:
                lines.append(f'    <geom name="cap{k}" type="capsule" fromto="{a[0]} {a[1]} {a[2]} {b_[0]} {b_[1]} {b_[2]}" size="{c["radius"]}"/>')
    lines += [
        '    <body name="quad" pos="0 0 1">',
        '      <freejoint name="root"/>',
        f'      <inertial pos="0 0 0" mass="{ac.mass!r}" diaginertia="{ix!r} {iy!r} {iz!r}"/>',
    ]
    for k, (x, y, z) in enumerate(ac.contact_points):
        lines.append(f'      <geom name="foot{k}" type="sphere" pos="{x} {y} {z}" size="0.012" friction="0.7 0.005 0.0001"/>')
    for k, (x, y, z) in enumerate(ac.rotor_pos):
        lines.append(f'      <site name="rotor{k + 1}" pos="{x} {y} {z + ac.rotor_height}" size="{ac.prop_diameter / 2} 0.002" type="cylinder" rgba="0.2 0.6 1 0.35"/>')
    lines += ["    </body>", "  </worldbody>", "</mujoco>"]
    return "\n".join(lines)


class MjQuad:
    """One aircraft in MuJoCo, stepped a tick at a time."""

    def __init__(
        self,
        ac: Aircraft,
        effects: Effects | None = None,
        task: dict | None = None,
        terrain: np.ndarray | None = None,
        ground: bool = True,
        input_rate_hz: float = 150.0,
        smoothing_hz: float | None = None,
        tick: float = TICK,
    ):
        self.ac = ac
        self.tick = tick
        self.model = mujoco.MjModel.from_xml_string(mjcf(ac, task, terrain, ground, tick))
        if task is not None and terrain is not None:
            lo, hi = float(terrain.min()), float(terrain.max())
            # MuJoCo keeps a height field as 0..1 of its span, rows from the low-y edge.
            self.model.hfield_data[:] = ((terrain - lo) / max(hi - lo, 1e-3)).astype(np.float32).ravel()
        self.data = mujoco.MjData(self.model)
        self.body = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_BODY, "quad")
        self.power = Powertrain(ac, effects)
        self.loop = RateLoop(ac, input_rate_hz, smoothing_hz)
        self.armed = True
        self.load = 0.0
        self.time = 0.0
        self._terrain = None
        if task is not None and terrain is not None:
            t = task["terrain"]
            self._terrain = (terrain, float(t["origin"][0]), float(t["origin"][1]), float(t["cell"]))
        self._flat = ground and self._terrain is None
        self.height_fn: Callable[[float, float], float] | None = None

    # ----- state

    @property
    def pos(self) -> np.ndarray:
        return self.data.qpos[0:3]

    @property
    def quat(self) -> np.ndarray:
        """Scalar first, body to world."""
        return self.data.qpos[3:7]

    @property
    def vel(self) -> np.ndarray:
        return self.data.qvel[0:3]

    @property
    def w(self) -> np.ndarray:
        """Turn rate in body axes."""
        return self.data.qvel[3:6]

    @property
    def mass(self) -> float:
        return self.ac.mass + self.load

    def set_load(self, kg: float) -> None:
        """Carry something at the centre of mass. The flight controller is not told, as in the game."""
        self.load = kg
        self.model.body_mass[self.body] = self.ac.mass + kg

    def reset(self, pos=(0.0, 0.0, 1.0), quat=(1.0, 0.0, 0.0, 0.0), vel=(0.0, 0.0, 0.0), w=(0.0, 0.0, 0.0), rotors=None, used_mah: float = 0.0, volts: float | None = None, armed: bool = True, airmode: bool = True) -> None:
        mujoco.mj_resetData(self.model, self.data)
        self.data.qpos[0:3] = pos
        self.data.qpos[3:7] = quat
        self.data.qvel[0:3] = vel
        self.data.qvel[3:6] = w
        mujoco.mj_forward(self.model, self.data)
        self.power.reset(rotors, used_mah, volts)
        self.loop.reset(airmode)
        self.armed = armed
        self.time = 0.0

    def ground_height(self, x: float, y: float) -> float:
        if self.height_fn is not None:
            return self.height_fn(x, y)
        if self._terrain is None:
            return 0.0 if self._flat else -1e9
        h, x0, y0, cell = self._terrain
        rows, cols = h.shape
        fx = min(max((x - x0) / cell, 0.0), cols - 1.001)
        fy = min(max((y - y0) / cell, 0.0), rows - 1.001)
        i, j = int(fx), int(fy)
        tx, ty = fx - i, fy - j
        return float((h[j, i] * (1 - tx) + h[j, i + 1] * tx) * (1 - ty) + (h[j + 1, i] * (1 - tx) + h[j + 1, i + 1] * tx) * ty)

    @property
    def touching(self) -> bool:
        return self.data.ncon > 0

    # ----- stepping

    def step_motors(self, cmds: Sequence[float], wind=(0.0, 0.0, 0.0)) -> None:
        """One tick with the motor commands given."""
        d = self.data
        qw, qx, qy, qz = d.qpos[3], d.qpos[4], d.qpos[5], d.qpos[6]
        # Rotation matrix, body to world.
        r00 = 1 - 2 * (qy * qy + qz * qz)
        r01 = 2 * (qx * qy - qw * qz)
        r02 = 2 * (qx * qz + qw * qy)
        r10 = 2 * (qx * qy + qw * qz)
        r11 = 1 - 2 * (qx * qx + qz * qz)
        r12 = 2 * (qy * qz - qw * qx)
        r20 = 2 * (qx * qz - qw * qy)
        r21 = 2 * (qy * qz + qw * qx)
        r22 = 1 - 2 * (qx * qx + qy * qy)
        ux = d.qvel[0] - wind[0]
        uy = d.qvel[1] - wind[1]
        uz = d.qvel[2] - wind[2]
        v_body = (r00 * ux + r10 * uy + r20 * uz, r01 * ux + r11 * uy + r21 * uz, r02 * ux + r12 * uy + r22 * uz)
        w = (d.qvel[3], d.qvel[4], d.qvel[5])
        agl = d.qpos[2] - self.ground_height(d.qpos[0], d.qpos[1])
        (fx, fy, fz), (tx, ty, tz), _ = self.power.step(self.tick, cmds, self.armed, v_body, w, agl, r22, self.mass)
        f = d.xfrc_applied[self.body]
        f[0] = r00 * fx + r01 * fy + r02 * fz
        f[1] = r10 * fx + r11 * fy + r12 * fz
        f[2] = r20 * fx + r21 * fy + r22 * fz
        f[3] = r00 * tx + r01 * ty + r02 * tz
        f[4] = r10 * tx + r11 * ty + r12 * tz
        f[5] = r20 * tx + r21 * ty + r22 * tz
        mujoco.mj_step(self.model, d)
        self.time += self.tick

    def step(self, rate: Sequence[float], throttle: float, wind=(0.0, 0.0, 0.0), smoothed: bool = False) -> None:
        """One tick with a command for the inner loop: turn rates about body x, y, z (rad/s) and a mixer throttle (0..1)."""
        d = self.data
        cmds = self.loop.step(self.tick, rate, throttle, (d.qvel[3], d.qvel[4], d.qvel[5]), self.armed, smoothed)
        self.step_motors(cmds, wind)

    def step_ctbr(self, thrust: float, rate: Sequence[float], wind=(0.0, 0.0, 0.0), ticks: int = 1) -> None:
        """`ticks` ticks with a collective thrust (m/s^2) and body rates (rad/s) held: what a policy gives."""
        thr = self.ac.throttle_for(thrust, self.mass)
        for _ in range(ticks):
            self.step(rate, thr, wind)
