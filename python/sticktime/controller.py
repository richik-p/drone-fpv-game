"""The inner loop of the game's flight controller: rate PID, mixer, airmode.

A port of the second half of `FlightController.update` in
`src/sim/controller.ts`, working about body x, y, z instead of the game's
roll, pitch and clockwise yaw (which only turns the yaw column of the mixer
around). What comes in is what a policy gives: a turn rate about each axis and
a mixer throttle. What goes out is a command for each motor.

The first half of the game's controller (sticks, rate curves, self-levelling,
height hold) is not here: its output is the rate asked for, which the export
writes as `act_wx, act_wy, act_wz`.
"""

from __future__ import annotations

import math

from .aircraft import Aircraft

TWO_PI = math.pi * 2
SMOOTHING_FLOOR_HZ = 30.0
SMOOTHING_CEIL_HZ = 120.0


def smoothing_cutoff(input_rate_hz: float) -> float:
    """The game's rule for how hard to smooth commands that arrive at a given rate."""
    return max(SMOOTHING_FLOOR_HZ, min(SMOOTHING_CEIL_HZ, 0.375 * input_rate_hz))


class _Axis:
    __slots__ = ("i", "d_filt", "prev_gyro", "sp1", "sp2", "sp3", "prev_sp", "sp_lp", "ff_filt")

    def __init__(self):
        self.i = 0.0
        self.d_filt = 0.0
        self.prev_gyro = 0.0
        self.sp1 = 0.0
        self.sp2 = 0.0
        self.sp3 = 0.0
        self.prev_sp = 0.0
        self.sp_lp = 0.0
        self.ff_filt = 0.0


class RateLoop:
    def __init__(self, ac: Aircraft, input_rate_hz: float = 150.0, smoothing_hz: float | None = None):
        c = ac.controller
        self.ac = ac
        self.gains = [(g["kp"], g["ki"], g["kd"], g["kff"], g["limit"]) for g in c["gains"]]
        self.mix = [c["mix"]["x"], c["mix"]["y"], c["mix"]["z"]]
        self.airmode_start = c["airmode_start"]
        self.d_hz = c["d_hz"]
        self.relax_hz = c["relax_hz"]
        self.ff_hz = c["ff_hz"]
        self.relax_threshold = c["relax_threshold"]
        self.i_limit_share = c["i_limit_share"]
        self.pt3 = c["pt3"]
        self.cutoff = smoothing_cutoff(input_rate_hz) if smoothing_hz is None else smoothing_hz
        self.axes = [_Axis(), _Axis(), _Axis()]
        self.airmode = False
        self.throttle_filt = 0.0
        self.throttle_out = 0.0
        self.setpoint = [0.0, 0.0, 0.0]
        self.motor_out = [0.0] * ac.rotors
        self.saturated = False

    def reset(self, airmode: bool = False) -> None:
        self.axes = [_Axis(), _Axis(), _Axis()]
        self.airmode = airmode
        self.throttle_filt = 0.0
        self.throttle_out = 0.0
        self.setpoint = [0.0, 0.0, 0.0]
        self.motor_out = [0.0] * self.ac.rotors

    def step(self, dt: float, rate, throttle: float, gyro, armed: bool = True, smoothed: bool = False):
        """One control tick.

        rate      turn rate asked for about body x, y, z (rad/s)
        throttle  mixer throttle asked for, 0..1
        gyro      turn rate measured about body x, y, z (rad/s)
        smoothed  the command has been through the controller's smoothing already
                  (the `sp_*` and `thr` columns): use it as it is

        Returns the motor commands, 0..1.
        """
        out = self.motor_out
        n = self.ac.rotors
        if not armed:
            self.reset()
            return out

        if smoothed:
            thr = throttle
            self.throttle_filt = thr
        else:
            k_thr = 1 - math.exp(-dt * TWO_PI * self.cutoff)
            self.throttle_filt += (throttle - self.throttle_filt) * k_thr
            thr = self.throttle_filt
        self.throttle_out = thr
        if not self.airmode and thr > self.airmode_start:
            self.airmode = True

        k_smooth = 1 - math.exp(-dt * TWO_PI * self.cutoff * self.pt3)
        k_d = 1 - math.exp(-dt * TWO_PI * self.d_hz)
        k_relax = 1 - math.exp(-dt * TWO_PI * self.relax_hz)
        k_ff = 1 - math.exp(-dt * TWO_PI * self.ff_hz)
        u = [0.0, 0.0, 0.0]
        for k in range(3):
            a = self.axes[k]
            kp, ki, kd, kff, limit = self.gains[k]
            if smoothed:
                a.sp1 = a.sp2 = a.sp3 = rate[k]
            else:
                a.sp1 += (rate[k] - a.sp1) * k_smooth
                a.sp2 += (a.sp1 - a.sp2) * k_smooth
                a.sp3 += (a.sp2 - a.sp3) * k_smooth
            sp = a.sp3
            g = gyro[k]
            err = sp - g

            sp_dot = (sp - a.prev_sp) / dt
            a.prev_sp = sp
            a.ff_filt += (sp_dot - a.ff_filt) * k_ff

            a.sp_lp += (sp - a.sp_lp) * k_relax
            relax = max(0.0, 1 - abs(sp - a.sp_lp) / self.relax_threshold)
            if self.airmode:
                a.i += err * ki * dt * relax
                i_lim = limit * self.i_limit_share
                if a.i > i_lim:
                    a.i = i_lim
                elif a.i < -i_lim:
                    a.i = -i_lim
            else:
                a.i = 0.0

            g_dot = (g - a.prev_gyro) / dt
            a.prev_gyro = g
            a.d_filt += (g_dot - a.d_filt) * k_d

            s = kp * err + a.i - kd * a.d_filt + kff * a.ff_filt
            if s > limit:
                s = limit
            elif s < -limit:
                s = -limit
            u[k] = s
            self.setpoint[k] = sp

        authority = 1.0 if self.airmode else min(1.0, thr / self.airmode_start)
        mix = [0.0] * n
        mix_min = math.inf
        mix_max = -math.inf
        mx, my, mz = self.mix
        for i in range(n):
            m = (u[0] * mx[i] + u[1] * my[i] + u[2] * mz[i]) * authority
            mix[i] = m
            if m < mix_min:
                mix_min = m
            if m > mix_max:
                mix_max = m
        rng = mix_max - mix_min
        t = thr
        sat = False
        if rng > 1:
            s = 1 / rng
            for i in range(n):
                mix[i] = mix[i] * s
            mix_min *= s
            mix_max *= s
            t = -mix_min
            sat = True
        elif self.airmode:
            if t < -mix_min:
                t = -mix_min
            elif t > 1 - mix_max:
                t = 1 - mix_max
        idle = self.ac.idle
        for i in range(n):
            c = t + mix[i]
            if c < 0:
                c = 0.0
                sat = True
            elif c > 1:
                c = 1.0
                sat = True
            out[i] = idle + (1 - idle) * c
        self.saturated = sat
        return out
