"""Motors, propellers, drag and the battery: the game's force model, in FLU axes.

This is a line-for-line port of the force part of `src/sim/quad.ts` and of
`src/sim/battery.ts`. It produces, for one tick, the force and the torque on
the body in the body's own axes; integrating them is left to the physics
engine (`mj.py`). Each effect can be switched off, which is how the parity
report shows what a plainer model would miss.

Plain floats, no arrays: it is called a thousand times a simulated second.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .aircraft import Aircraft

TWO_PI = math.pi * 2


@dataclass
class Effects:
    """What the force model includes. All on is the game; `plain()` is thrust = k w^2 behind a motor lag, at the battery's voltage, and nothing else."""

    inflow: bool = True  # thrust falling as air comes down through the rotor
    body_drag: bool = True
    rotor_drag: bool = True
    angular_drag: bool = True
    ground_effect: bool = True
    prop_wash: bool = True
    sag: bool = True  # battery voltage under load limits the top rotor speed
    rotor_inertia: bool = True  # yaw kick from speeding rotors up and down

    @staticmethod
    def plain() -> "Effects":
        """No drag, no loss of thrust with airspeed, no ground effect, no wake. The battery is kept: without it the thrust is wrong by the square of the voltage."""
        return Effects(inflow=False, body_drag=False, rotor_drag=False, angular_drag=False, ground_effect=False, prop_wash=False, sag=True, rotor_inertia=False)

    @staticmethod
    def bare() -> "Effects":
        """As `plain`, and the battery always at its nominal voltage."""
        return Effects(False, False, False, False, False, False, False, False)


def _smoothstep(a: float, b: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


class Mulberry32:
    """The game's small random number generator, bit for bit."""

    def __init__(self, seed: int = 1234567):
        self.a = seed & 0xFFFFFFFF

    def __call__(self) -> float:
        self.a = (self.a + 0x6D2B79F5) & 0xFFFFFFFF
        t = self.a
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296


_OCV_SOC = [0, 0.03, 0.07, 0.12, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]
_OCV_V = [3.2, 3.42, 3.55, 3.64, 3.71, 3.75, 3.78, 3.81, 3.86, 3.93, 4.01, 4.1, 4.2]


def open_circuit_cell_voltage(soc: float) -> float:
    s = max(0.0, min(1.0, soc))
    for i in range(1, len(_OCV_SOC)):
        if s <= _OCV_SOC[i]:
            t = (s - _OCV_SOC[i - 1]) / (_OCV_SOC[i] - _OCV_SOC[i - 1])
            return _OCV_V[i - 1] + (_OCV_V[i] - _OCV_V[i - 1]) * t
    return _OCV_V[-1]


class Battery:
    def __init__(self, cells: int, capacity_mah: float, resistance: float):
        self.cells = cells
        self.capacity_mah = capacity_mah
        self.resistance = resistance
        self.infinite = False
        self.used_mah = 0.0
        self.current = 0.0
        self.voltage = self.open_circuit()

    def reset(self, used_mah: float = 0.0, voltage: float | None = None) -> None:
        self.used_mah = used_mah
        self.current = 0.0
        self.voltage = self.open_circuit() if voltage is None else voltage

    @property
    def soc(self) -> float:
        return max(0.0, 1 - self.used_mah / self.capacity_mah)

    def open_circuit(self) -> float:
        return open_circuit_cell_voltage(self.soc) * self.cells

    def step(self, dt: float, current: float) -> None:
        soc = self.soc
        r = self.resistance * (1 + 0.9 * (1 - soc) * (1 - soc))
        ocv = self.open_circuit()
        self.current = current
        self.voltage = max(ocv * 0.55, ocv - current * r)
        if not self.infinite:
            self.used_mah += (current * dt) / 3.6


class Powertrain:
    """Four motors and what the air does: one call per tick gives the wrench on the body."""

    def __init__(self, ac: Aircraft, effects: Effects | None = None, seed: int = 1234567):
        self.ac = ac
        self.effects = effects or Effects()
        self.battery = Battery(ac.cells, ac.capacity_mah, ac.resistance)
        self.rng = Mulberry32(seed)
        self.omega = [0.0] * ac.rotors
        self.thrust = [0.0] * ac.rotors
        self.wash_noise = [0.0] * ac.rotors
        self.wash = 0.0
        self.last_total_thrust = 0.0
        self.airspeed = 0.0

    def reset(self, omega=None, used_mah: float = 0.0, voltage: float | None = None) -> None:
        n = self.ac.rotors
        self.omega = [0.0] * n if omega is None else [float(v) for v in omega]
        self.thrust = [0.0] * n
        self.wash_noise = [0.0] * n
        self.wash = 0.0
        # The game starts this at nothing; a drone picked up mid-flight has been making thrust.
        self.last_total_thrust = 0.0 if omega is None else sum(self.ac.k_thrust * w * w for w in self.omega)
        self.battery.reset(used_mah, voltage)

    def step(self, dt: float, cmds, armed: bool, v_body, w, agl: float, up_z: float, mass: float):
        """Advance the motors one tick.

        cmds     motor commands, 0..1 of the top rotor speed at the present voltage
        v_body   velocity relative to the air, in body axes (m/s)
        w        turn rate in body axes (rad/s)
        agl      height above the ground under the aircraft (m)
        up_z     cosine of the tilt away from upright
        mass     the aircraft with what it carries (kg)

        Returns (force, torque, current): the force and torque on the body in
        body axes (gravity not included), and the battery current (A).
        """
        ac = self.ac
        fx_on = self.effects
        vx, vy, vz = v_body
        wx, wy, wz = w
        self.airspeed = math.sqrt(vx * vx + vy * vy + vz * vz)

        volts = self.battery.voltage if fx_on.sag else ac.nominal_voltage
        omega_max = ac.max_omega * (volts / ac.nominal_voltage)
        d = ac.prop_diameter
        disc_area = math.pi * 0.25 * d * d

        ge = 1.0
        if fx_on.ground_effect and up_z > 0:
            r = d * 0.5
            z = max(agl + ac.rotor_height, 0.5 * r)
            x = r / (4 * z)
            ge = 1 + min(ac.ge_cap, ac.ge_gain * x * x) * up_z

        wash = 0.0
        if fx_on.prop_wash:
            t_avg = max(self.last_total_thrust / 4, mass * ac.gravity * 0.08)
            v_induced = math.sqrt(t_avg / (2 * ac.air_density * disc_area))
            descent = -vz / v_induced
            lateral = math.hypot(vy, vx) / v_induced
            core = _smoothstep(0.3, 0.8, descent) * (1 - _smoothstep(1.7, 2.6, descent))
            wash = core * (1 - _smoothstep(0.7, 1.9, lateral))
        self.wash += (wash - self.wash) * (1 - math.exp(-dt / (0.08 if wash > self.wash else 0.22)))
        wash_level = self.wash
        k_noise = 1 - math.exp(-dt * TWO_PI * 22)

        thrust_sum = 0.0
        tq_x = 0.0
        tq_y = 0.0
        tq_z = 0.0
        omega_sum = 0.0
        mech_power = 0.0
        a_up = 1 - math.exp(-dt / ac.motor_tau_up)
        a_down = 1 - math.exp(-dt / ac.motor_tau_down)
        k_t = ac.k_thrust
        for i in range(ac.rotors):
            rx, ry, _ = ac.rotor_pos[i]
            spin = ac.rotor_spin[i]
            cur = self.omega[i]
            target = cmds[i] * omega_max if armed else 0.0
            nxt = cur + (target - cur) * (a_up if target > cur else a_down)
            w_dot = (nxt - cur) / dt
            self.omega[i] = nxt
            omega_sum += nxt

            # Air speed down through this rotor, with the body's own turning.
            v_ax = vz + (wx * ry - wy * rx)
            inflow = 0.0
            if nxt > 40:
                inflow = 1.0
                if fx_on.inflow:
                    inflow = 1 - (v_ax * TWO_PI) / (ac.zero_thrust_advance * nxt * d)
                    if inflow < 0:
                        inflow = 0.0
                    elif inflow > 1.18:
                        inflow = 1.18
            thrust = k_t * nxt * nxt * inflow * ge
            if wash_level > 0.001:
                n = self.wash_noise[i] + ((self.rng() * 2 - 1) * 3.2 - self.wash_noise[i]) * k_noise
                self.wash_noise[i] = n
                thrust *= max(0.0, 1 - 0.1 * wash_level + 0.34 * wash_level * n)
            self.thrust[i] = thrust
            thrust_sum += thrust
            tq_y += rx * thrust
            tq_x += -ry * thrust
            drag = ac.torque_ratio * thrust
            spin_up = ac.rotor_inertia * w_dot if fx_on.rotor_inertia else 0.0
            tq_z += -spin * (drag + spin_up)
            mech_power += (drag + ac.rotor_inertia * max(0.0, w_dot)) * nxt
        self.last_total_thrust = thrust_sum
        # (The sums above are the game's tqX and tqZ, which are about its right and back axes: -y and -x here.)
        torque_x = -tq_x
        torque_y = -tq_y

        speed_b = math.sqrt(vx * vx + vy * vy + vz * vz)
        qd = 0.5 * ac.air_density * speed_b if fx_on.body_drag else 0.0
        rot = ac.rotor_drag * (omega_sum / (4 * ac.max_omega)) if fx_on.rotor_drag else 0.0
        ax_, ay_, az_ = ac.drag_area
        force = (-qd * ax_ * vx - rot * vx, -qd * ay_ * vy - rot * vy, -qd * az_ * vz + thrust_sum)

        if fx_on.angular_drag:
            w_mag = math.sqrt(wx * wx + wy * wy + wz * wz)
            torque_x -= ac.angular_drag * w_mag * wx
            torque_y -= ac.angular_drag * w_mag * wy
            tq_z -= ac.angular_drag * w_mag * wz

        current = ac.idle_current + (min(mech_power / (ac.motor_efficiency * max(volts, 1.0)), ac.max_motor_current * 4) if armed else 0.0)
        self.battery.step(dt, current)
        return force, (torque_x, torque_y, tq_z), current
