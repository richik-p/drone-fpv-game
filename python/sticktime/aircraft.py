"""The aircraft, read from the file the export writes (`learn/aircraft/<code>.json`)."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Aircraft:
    code: str
    name: str
    mass: float
    inertia: tuple[float, float, float]
    #: (x, y, z) of each rotor in the body, and +1 if its propeller turns counter-clockwise seen from above.
    rotor_pos: list[tuple[float, float, float]]
    rotor_spin: list[int]
    prop_diameter: float
    max_thrust: float
    max_omega: float
    nominal_voltage: float
    torque_ratio: float
    rotor_inertia: float
    motor_tau_up: float
    motor_tau_down: float
    idle: float
    zero_thrust_advance: float
    drag_area: tuple[float, float, float]
    rotor_drag: float
    angular_drag: float
    contact_points: list[tuple[float, float, float]]
    max_motor_current: float
    idle_current: float
    motor_efficiency: float
    cells: int
    capacity_mah: float
    resistance: float
    gravity: float
    air_density: float
    ge_gain: float
    ge_cap: float
    rotor_height: float
    controller: dict = field(default_factory=dict)
    limits: dict = field(default_factory=dict)
    raw: dict = field(default_factory=dict)

    @property
    def k_thrust(self) -> float:
        """Thrust per rotor speed squared (N s^2), at rest."""
        return self.max_thrust / (self.max_omega * self.max_omega)

    @property
    def rotors(self) -> int:
        return len(self.rotor_pos)

    def collective(self, throttle: float, mass: float | None = None) -> float:
        """Collective thrust per unit of mass (m/s^2) that a mixer throttle asks for: still air, nominal voltage."""
        u = self.idle + (1 - self.idle) * min(1.0, max(0.0, throttle))
        return self.rotors * self.max_thrust * u * u / (self.mass if mass is None else mass)

    def throttle_for(self, collective: float, mass: float | None = None) -> float:
        """The mixer throttle that asks for that collective thrust. The inverse of `collective`."""
        m = self.mass if mass is None else mass
        u = math.sqrt(max(0.0, collective * m / (self.rotors * self.max_thrust)))
        return min(1.0, max(0.0, (u - self.idle) / (1 - self.idle)))

    @property
    def hover_throttle(self) -> float:
        return self.throttle_for(self.gravity)

    @property
    def hover_omega(self) -> float:
        return math.sqrt(self.mass * self.gravity / (self.rotors * self.k_thrust))


def from_card(card: dict) -> Aircraft:
    if card.get("format") != 1:
        raise ValueError(f"aircraft file format {card.get('format')!r} is not one this code reads")
    c = card["constants"]
    b = card["battery"]
    return Aircraft(
        code=card["code"],
        name=card["name"],
        mass=float(card["mass"]),
        inertia=tuple(float(v) for v in card["inertia"]),
        rotor_pos=[tuple(float(v) for v in r["pos"]) for r in card["rotors"]],
        rotor_spin=[int(r["spin"]) for r in card["rotors"]],
        prop_diameter=float(card["prop_diameter"]),
        max_thrust=float(card["max_thrust"]),
        max_omega=float(card["max_omega"]),
        nominal_voltage=float(card["nominal_voltage"]),
        torque_ratio=float(card["torque_ratio"]),
        rotor_inertia=float(card["rotor_inertia"]),
        motor_tau_up=float(card["motor_tau_up"]),
        motor_tau_down=float(card["motor_tau_down"]),
        idle=float(card["idle"]),
        zero_thrust_advance=float(card["zero_thrust_advance"]),
        drag_area=tuple(float(v) for v in card["drag_area"]),
        rotor_drag=float(card["rotor_drag"]),
        angular_drag=float(card["angular_drag"]),
        contact_points=[tuple(float(v) for v in p) for p in card["contact_points"]],
        max_motor_current=float(card["max_motor_current"]),
        idle_current=float(card["idle_current"]),
        motor_efficiency=float(card["motor_efficiency"]),
        cells=int(b["cells"]),
        capacity_mah=float(b["capacity_mah"]),
        resistance=float(b["resistance"]),
        gravity=float(c["gravity"]),
        air_density=float(c["air_density"]),
        ge_gain=float(c["ground_effect_gain"]),
        ge_cap=float(c["ground_effect_cap"]),
        rotor_height=float(c["rotor_height"]),
        controller=card["controller"],
        limits=card.get("limits", {}),
        raw=card,
    )


def load(path: str | Path) -> Aircraft:
    with open(path, encoding="utf-8") as f:
        return from_card(json.load(f))
