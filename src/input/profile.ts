/**
 * Controller profiles: which raw axis drives which stick, which way, and
 * over what travel. Pure data and maths, no browser APIs, so it is unit-tested.
 *
 * Stick conventions (same as the flight controller):
 *   roll + = stick right, pitch + = stick forward (nose down),
 *   yaw + = stick right (clockwise), throttle 0..1.
 */

import type { Sticks } from '../sim/controller';

export type Channel = 'roll' | 'pitch' | 'yaw' | 'throttle';
export const CHANNELS: Channel[] = ['throttle', 'yaw', 'pitch', 'roll'];

export interface AxisMap {
  /** Index into Gamepad.axes. */
  index: number;
  /** Raw value at the positive end (right / forward / throttle up). */
  hi: number;
  /** Raw value at the negative end. */
  lo: number;
  /** Raw value at rest. For a non-sprung throttle this is not used. */
  center: number;
}

/** A switch or button: a gamepad button, or an auxiliary axis past a threshold. */
export type SwitchMap = { kind: 'button'; index: number } | { kind: 'axis'; index: number; onAbove: boolean; threshold: number };

export type ThrottleMode =
  /** The whole stick travel is 0..100 %. For radios, whose throttle stays where you leave it. */
  | 'full'
  /** Centre is 0 %, fully up is 100 %, below centre is 0 %. For spring-centred gamepad sticks. */
  | 'centerUp';

export interface InputProfile {
  /** Gamepad.id this profile was made for. */
  deviceId: string;
  axes: Record<Channel, AxisMap>;
  arm: SwitchMap | null;
  reset: SwitchMap | null;
  throttleMode: ThrottleMode;
  /**
   * Fraction of travel around centre treated as zero. Radios have accurate
   * gimbals and get 0; a deadzone on a radio makes small corrections
   * impossible and teaches the wrong feel.
   */
  deadzone: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Map a raw axis value to -1..1 through a centre, per side, with an optional deadzone. */
export function centredAxis(raw: number, m: AxisMap, deadzone: number): number {
  const up = m.hi - m.center;
  const down = m.center - m.lo;
  let v: number;
  // hi and lo may be on either side of centre (an inverted axis has hi < lo).
  const d = raw - m.center;
  if ((d >= 0) === (up >= 0)) v = Math.abs(up) > 1e-6 ? d / up : 0;
  else v = Math.abs(down) > 1e-6 ? -d / -down : 0;
  v = clamp(v, -1, 1);
  if (deadzone > 0) {
    const a = Math.abs(v);
    v = a <= deadzone ? 0 : (Math.sign(v) * (a - deadzone)) / (1 - deadzone);
  }
  return v;
}

/** Map a raw axis value to 0..1 across its whole travel. */
export function fullAxis(raw: number, m: AxisMap): number {
  const span = m.hi - m.lo;
  if (Math.abs(span) < 1e-6) return 0;
  // "+ 0" turns a negative zero (inverted axis at its low end) into a plain zero.
  return clamp((raw - m.lo) / span, 0, 1) + 0;
}

export function readSwitch(s: SwitchMap | null, axes: ArrayLike<number>, buttons: ArrayLike<{ pressed: boolean }>): boolean {
  if (!s) return false;
  if (s.kind === 'button') return buttons[s.index]?.pressed ?? false;
  const v = axes[s.index] ?? 0;
  return s.onAbove ? v > s.threshold : v < s.threshold;
}

export function sticksFromProfile(p: InputProfile, axes: ArrayLike<number>, out: Sticks): Sticks {
  const a = p.axes;
  out.roll = centredAxis(axes[a.roll.index] ?? 0, a.roll, p.deadzone);
  out.pitch = centredAxis(axes[a.pitch.index] ?? 0, a.pitch, p.deadzone);
  out.yaw = centredAxis(axes[a.yaw.index] ?? 0, a.yaw, p.deadzone);
  const t = axes[a.throttle.index] ?? 0;
  if (p.throttleMode === 'full') out.throttle = fullAxis(t, a.throttle);
  else out.throttle = Math.max(0, centredAxis(t, a.throttle, p.deadzone));
  return out;
}

/**
 * The throttle stick as a climb control, -1 (down) .. 1 (up), for height hold.
 * A stick that springs back reads 0 at rest; one that stays put reads 0 at half travel.
 */
export function climbFromProfile(p: InputProfile, axes: ArrayLike<number>): number {
  const a = p.axes.throttle;
  const t = axes[a.index] ?? 0;
  if (p.throttleMode === 'full') return fullAxis(t, a) * 2 - 1;
  return centredAxis(t, a, p.deadzone);
}

/**
 * A ready-made Mode 2 profile for controllers the browser reports with the
 * "standard" layout (Xbox, PlayStation and the like): left stick throttle and
 * yaw, right stick pitch and roll. Stick up reads -1 on these.
 */
export function standardGamepadProfile(deviceId: string): InputProfile {
  return {
    deviceId,
    axes: {
      yaw: { index: 0, lo: -1, hi: 1, center: 0 },
      throttle: { index: 1, lo: 1, hi: -1, center: 0 },
      roll: { index: 2, lo: -1, hi: 1, center: 0 },
      pitch: { index: 3, lo: 1, hi: -1, center: 0 },
    },
    arm: { kind: 'button', index: 0 },
    reset: { kind: 'button', index: 3 },
    throttleMode: 'centerUp',
    deadzone: 0.08,
  };
}

// ------------------------------------------------------------------ mapping wizard

export type WizardStep = 'sweep' | 'rest' | 'throttle' | 'yaw' | 'pitch' | 'roll' | 'arm' | 'done';

export const WIZARD_PROMPTS: Record<WizardStep, { title: string; body: string }> = {
  sweep: {
    title: 'Move both sticks in full circles',
    body: 'Go all the way to every corner a few times. This measures the travel of each stick, and it wakes up axes that browsers report as zero until they have passed through the middle.',
  },
  rest: {
    title: 'Let go of the sticks',
    body: 'Leave the sticks centred. If your throttle stays where you put it, pull it all the way down. Hold still for a moment.',
  },
  throttle: { title: 'Push the throttle all the way up', body: 'Then bring it back down.' },
  yaw: { title: 'Push the yaw stick all the way right', body: 'On a Mode 2 radio that is the left stick, pushed right.' },
  pitch: { title: 'Push the pitch stick all the way forward', body: 'On a Mode 2 radio that is the right stick, pushed away from you.' },
  roll: { title: 'Push the roll stick all the way right', body: 'On a Mode 2 radio that is the right stick, pushed right.' },
  arm: {
    title: 'Flip the switch or press the button you want for arming',
    body: 'On a real quad this is a switch you can reach without letting go of the sticks. You can skip this and arm with the Enter key.',
  },
  done: { title: 'Check the sticks', body: 'Move each stick and watch the display. If something is backwards, run the setup again.' },
};

/**
 * Works out a profile from live gamepad readings. Feed it every frame.
 *
 * The pilot is asked to move one stick at a time; the axis that moves most
 * from its resting value is that stick, and the direction it moved is its
 * positive direction. Nothing has to be typed, and the axis order of the
 * radio does not matter.
 */
export class MappingWizard {
  step: WizardStep = 'sweep';
  /** 0..1 progress of the current step, for a progress bar. */
  progress = 0;
  readonly min: number[] = [];
  readonly max: number[] = [];
  private rest: number[] = [];
  private restButtons: boolean[] = [];
  private hold = 0;
  private sweepTime = 0;
  private candidate = -1;
  /** Which axis each stick turned out to be, and which way is positive. Travel is worked out at the end. */
  private readonly assigned = new Map<Channel, { index: number; positiveIsMax: boolean; rest: number }>();
  private arm: SwitchMap | null = null;

  constructor(readonly deviceId: string) {}

  update(dt: number, axes: ArrayLike<number>, buttons: ArrayLike<{ pressed: boolean }>): void {
    const n = axes.length;
    for (let i = 0; i < n; i++) {
      const v = axes[i] ?? 0;
      if (this.min[i] === undefined || v < this.min[i]!) this.min[i] = v;
      if (this.max[i] === undefined || v > this.max[i]!) this.max[i] = v;
    }
    switch (this.step) {
      case 'sweep': {
        // Done when at least four axes have covered most of a normal range.
        let wide = 0;
        for (let i = 0; i < n; i++) if ((this.max[i] ?? 0) - (this.min[i] ?? 0) > 1.2) wide++;
        this.sweepTime += dt;
        this.progress = Math.min(1, wide / 4) * Math.min(1, this.sweepTime / 2.5);
        if (wide >= 4 && this.sweepTime > 2.5) this.next('rest');
        break;
      }
      case 'rest': {
        // Wait for everything to hold still.
        let still = true;
        for (let i = 0; i < n; i++) {
          if (Math.abs((axes[i] ?? 0) - (this.rest[i] ?? 99)) > 0.03) still = false;
        }
        if (!still) {
          this.rest = Array.from({ length: n }, (_, i) => axes[i] ?? 0);
          this.hold = 0;
        } else {
          this.hold += dt;
        }
        this.progress = Math.min(1, this.hold / 1.0);
        if (this.hold >= 1.0) {
          this.restButtons = Array.from({ length: buttons.length }, (_, i) => buttons[i]?.pressed ?? false);
          this.next('throttle');
        }
        break;
      }
      case 'throttle':
      case 'yaw':
      case 'pitch':
      case 'roll': {
        const ch = this.step;
        let best = -1;
        let bestMove = 0;
        const used = new Set([...this.assigned.values()].map((m) => m.index));
        for (let i = 0; i < n; i++) {
          if (used.has(i)) continue;
          const range = Math.max(0.2, (this.max[i] ?? 1) - (this.min[i] ?? -1));
          const move = Math.abs((axes[i] ?? 0) - (this.rest[i] ?? 0)) / range;
          if (move > bestMove) {
            bestMove = move;
            best = i;
          }
        }
        // A sprung stick moves half its range from centre; a throttle resting at the bottom moves all of it.
        if (best >= 0 && bestMove > 0.38) {
          if (best !== this.candidate) {
            this.candidate = best;
            this.hold = 0;
          }
          this.hold += dt;
        } else {
          this.hold = 0;
          this.candidate = -1;
        }
        this.progress = Math.min(1, this.hold / 0.35);
        if (this.hold >= 0.35 && best >= 0) {
          const rest = this.rest[best] ?? 0;
          this.assigned.set(ch, { index: best, positiveIsMax: (axes[best] ?? 0) > rest, rest });
          const order: WizardStep[] = ['throttle', 'yaw', 'pitch', 'roll', 'arm'];
          this.next(order[order.indexOf(ch) + 1]!);
        }
        break;
      }
      case 'arm': {
        for (let i = 0; i < buttons.length; i++) {
          if ((buttons[i]?.pressed ?? false) && !(this.restButtons[i] ?? false)) {
            this.arm = { kind: 'button', index: i };
            this.next('done');
            return;
          }
        }
        const used = new Set([...this.assigned.values()].map((m) => m.index));
        for (let i = 0; i < n; i++) {
          if (used.has(i)) continue;
          const v = axes[i] ?? 0;
          const r = this.rest[i] ?? 0;
          if (Math.abs(v - r) > 0.6) {
            this.arm = { kind: 'axis', index: i, onAbove: v > r, threshold: (v + r) / 2 };
            this.next('done');
            return;
          }
        }
        break;
      }
      case 'done':
        break;
    }
  }

  /** Skip the optional arm-switch step. */
  skip(): void {
    if (this.step === 'arm') this.next('done');
  }

  private next(step: WizardStep): void {
    this.step = step;
    this.hold = 0;
    this.candidate = -1;
    this.progress = 0;
  }

  /**
   * Travel of a stick that springs back to centre. Each side uses the
   * excursion seen on that side, unless it is clearly shorter than the other
   * (the pilot's sweep missed that corner): then the longer one is used for
   * both, because radios and gamepads are close to symmetric about centre.
   */
  private centred(a: { index: number; positiveIsMax: boolean; rest: number }): AxisMap {
    const up = (this.max[a.index] ?? 1) - a.rest;
    const down = a.rest - (this.min[a.index] ?? -1);
    const big = Math.max(up, down, 0.05);
    const hi = a.rest + (up >= 0.85 * big ? up : big);
    const lo = a.rest - (down >= 0.85 * big ? down : big);
    return a.positiveIsMax ? { index: a.index, hi, lo, center: a.rest } : { index: a.index, hi: lo, lo: hi, center: a.rest };
  }

  result(): InputProfile | null {
    const t = this.assigned.get('throttle');
    const y = this.assigned.get('yaw');
    const p = this.assigned.get('pitch');
    const r = this.assigned.get('roll');
    if (!t || !y || !p || !r) return null;
    // A throttle that rests near the middle of its travel is a spring-centred stick (a gamepad).
    const lo = this.min[t.index] ?? -1;
    const hi = this.max[t.index] ?? 1;
    const sprung = Math.abs(t.rest - (hi + lo) / 2) < 0.25 * Math.abs(hi - lo);
    const throttle: AxisMap = sprung
      ? this.centred(t)
      : { index: t.index, hi: t.positiveIsMax ? hi : lo, lo: t.positiveIsMax ? lo : hi, center: (hi + lo) / 2 };
    return {
      deviceId: this.deviceId,
      axes: { throttle, yaw: this.centred(y), pitch: this.centred(p), roll: this.centred(r) },
      arm: this.arm,
      reset: null,
      throttleMode: sprung ? 'centerUp' : 'full',
      // A sprung throttle means a gamepad, whose sticks do not return to exactly the same spot.
      deadzone: sprung ? 0.06 : 0,
    };
  }
}
