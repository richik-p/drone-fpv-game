/**
 * Reads sticks from a radio or gamepad through the Gamepad API, with a
 * keyboard fallback. One reading per rendered frame.
 */

import type { Sticks } from '../sim/controller';
import { climbFromProfile, readSwitch, standardGamepadProfile, sticksFromProfile, type InputProfile } from './profile';

export type InputSource = 'radio' | 'gamepad' | 'keyboard';

export interface InputFrame {
  sticks: Sticks;
  source: InputSource;
  /** Level of the arm switch, or null when arming is a toggle (button or key). */
  armSwitch: boolean | null;
  /** True on the frame an arm button or key was pressed. */
  armToggle: boolean;
  /** True on the frame reset was pressed. */
  reset: boolean;
  /** A controller is connected but has no mapping yet. */
  needsSetup: boolean;
  deviceName: string | null;
}

const STORE_KEY = 'sticktime.inputProfiles.v1';

export interface ProfileStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class InputManager {
  readonly frame: InputFrame = {
    sticks: { roll: 0, pitch: 0, yaw: 0, throttle: 0 },
    source: 'keyboard',
    armSwitch: null,
    armToggle: false,
    reset: false,
    needsSetup: false,
    deviceName: null,
  };
  /** Raw axes of the active device this frame, for the setup screen. */
  rawAxes: readonly number[] = [];
  rawButtons: readonly { pressed: boolean }[] = [];
  /** Device chosen by the pilot (Gamepad.index), or -1 for automatic. */
  preferred = -1;
  /** Set while flying, so the flight keys do not also scroll the page. */
  capture = false;
  /**
   * Height hold is flying the throttle: the throttle value handed to the sim
   * is then a climb control, 0.5 at rest, 1 = climb, 0 = descend. On the
   * keyboard W and S spring back instead of staying where they were left.
   */
  climbMode = false;

  private profiles: Record<string, InputProfile> = {};
  private readonly keys = new Set<string>();
  private readonly pressed = new Set<string>();
  private kbThrottle = 0;
  private kbClimb = 0;
  private readonly kb: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  private prevArm = false;
  private prevReset = false;
  private lastPadActivity = -1e9;
  private lastKeyActivity = -1e9;
  private clock = 0;

  constructor(
    private readonly store: ProfileStore,
    target: Window = window,
  ) {
    try {
      const raw = store.getItem(STORE_KEY);
      if (raw) this.profiles = JSON.parse(raw) as Record<string, InputProfile>;
    } catch {
      this.profiles = {};
    }
    target.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (FLIGHT_KEYS.has(e.code)) {
        this.lastKeyActivity = this.clock;
        // Only while flying: in the menus, arrows scroll and Space presses buttons.
        if (this.capture) e.preventDefault();
      }
    });
    target.addEventListener('keyup', (e) => this.keys.delete(e.code));
    target.addEventListener('blur', () => this.keys.clear());
  }

  /** Was this key pressed since the last call? Consumes the press. */
  takeKey(code: string): boolean {
    return this.pressed.delete(code);
  }

  clearKeys(): void {
    this.pressed.clear();
  }

  profileFor(deviceId: string): InputProfile | null {
    return this.profiles[deviceId] ?? null;
  }

  saveProfile(p: InputProfile): void {
    this.profiles[p.deviceId] = p;
    this.persist();
  }

  forgetProfile(deviceId: string): void {
    delete this.profiles[deviceId];
    this.persist();
  }

  private persist(): void {
    try {
      this.store.setItem(STORE_KEY, JSON.stringify(this.profiles));
    } catch {
      /* storage full or blocked: the mapping still works for this visit */
    }
  }

  /**
   * True when the browser refuses to let this page read controllers at all.
   * That happens inside embedded frames that have not been given the
   * "gamepad" permission; the fix is to open the game in its own tab.
   */
  blocked = false;

  /** Connected controllers, in browser order. */
  devices(): Gamepad[] {
    let list: readonly (Gamepad | null)[] = [];
    try {
      if (typeof navigator !== 'undefined' && navigator.getGamepads) list = navigator.getGamepads();
      this.blocked = false;
    } catch {
      this.blocked = true;
    }
    const out: Gamepad[] = [];
    for (const g of list) if (g && g.connected && g.axes.length >= 4) out.push(g);
    return out;
  }

  activeDevice(): Gamepad | null {
    const list = this.devices();
    if (list.length === 0) return null;
    return list.find((g) => g.index === this.preferred) ?? list.find((g) => this.profiles[g.id]) ?? list[0]!;
  }

  poll(dt: number): InputFrame {
    this.clock += dt;
    const f = this.frame;
    f.armToggle = false;
    f.reset = false;
    f.armSwitch = null;
    f.needsSetup = false;

    this.readKeyboard(dt);
    const pad = this.activeDevice();
    this.rawAxes = pad ? pad.axes : [];
    this.rawButtons = pad ? pad.buttons : [];
    f.deviceName = pad ? pad.id : null;

    let profile: InputProfile | null = null;
    if (pad) {
      profile = this.profiles[pad.id] ?? (pad.mapping === 'standard' ? standardGamepadProfile(pad.id) : null);
      f.needsSetup = profile === null;
    }

    // The keyboard takes over while its flight keys are in use, so a pad lying on the desk does not fight it.
    const keyboardActive = this.clock - this.lastKeyActivity < 1.5 && this.clock - this.lastPadActivity > 1.5;
    if (pad && profile && !keyboardActive) {
      const before = f.sticks.roll + f.sticks.pitch + f.sticks.yaw + f.sticks.throttle;
      sticksFromProfile(profile, pad.axes, f.sticks);
      if (this.climbMode) f.sticks.throttle = 0.5 + 0.5 * climbFromProfile(profile, pad.axes);
      const after = f.sticks.roll + f.sticks.pitch + f.sticks.yaw + f.sticks.throttle;
      if (Math.abs(after - before) > 0.02) this.lastPadActivity = this.clock;
      f.source = profile.throttleMode === 'full' ? 'radio' : 'gamepad';
      const arm = readSwitch(profile.arm, pad.axes, pad.buttons);
      if (profile.arm?.kind === 'axis') f.armSwitch = arm;
      else if (arm && !this.prevArm) f.armToggle = true;
      this.prevArm = arm;
      const reset = readSwitch(profile.reset, pad.axes, pad.buttons);
      if (reset && !this.prevReset) f.reset = true;
      this.prevReset = reset;
    } else {
      f.sticks.roll = this.kb.roll;
      f.sticks.pitch = this.kb.pitch;
      f.sticks.yaw = this.kb.yaw;
      f.sticks.throttle = this.climbMode ? 0.5 + 0.5 * this.kbClimb : this.kb.throttle;
      f.source = 'keyboard';
    }
    if (this.takeKey('Enter')) f.armToggle = true;
    if (this.takeKey('KeyR')) f.reset = true;
    return f;
  }

  /**
   * Keyboard "sticks". Keys are on/off, so each axis eases toward a partial
   * deflection; throttle holds its position like a real throttle stick.
   * Good enough to look around; not a way to learn to fly.
   */
  private readKeyboard(dt: number): void {
    const k = this.keys;
    const axis = (neg: string, pos: string) => (k.has(pos) ? 1 : 0) - (k.has(neg) ? 1 : 0);
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    // With height hold the tilt limit is small, so a key can ask for more of it.
    const boost = shift ? 1 : this.climbMode ? 0.6 : 0.42;
    const ease = (cur: number, target: number) => cur + (target - cur) * (1 - Math.exp(-dt * (target === 0 ? 14 : 9)));
    this.kb.roll = ease(this.kb.roll, axis('ArrowLeft', 'ArrowRight') * boost);
    this.kb.pitch = ease(this.kb.pitch, axis('ArrowDown', 'ArrowUp') * boost);
    this.kb.yaw = ease(this.kb.yaw, axis('KeyA', 'KeyD') * 0.5);
    this.kbThrottle = Math.max(0, Math.min(1, this.kbThrottle + axis('KeyS', 'KeyW') * dt * 0.55));
    if (k.has('KeyX')) this.kbThrottle = 0;
    this.kb.throttle = this.kbThrottle;
    // Climb control: W up, S down, both released = hold. Shift gives the full rate.
    const climb = axis('KeyS', 'KeyW') * (shift ? 1 : 0.7);
    this.kbClimb += (climb - this.kbClimb) * (1 - Math.exp(-dt * 12));
  }

  /** Put the keyboard throttle back to zero (after a reset). */
  zeroKeyboardThrottle(): void {
    this.kbThrottle = 0;
    this.kbClimb = 0;
  }
}

const FLIGHT_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyX', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}
