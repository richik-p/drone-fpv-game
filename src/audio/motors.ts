/**
 * Motor and airflow sound, synthesised from the simulated rotor speeds.
 *
 * Each motor is a pair of oscillators at its shaft and blade-pass frequency;
 * loudness follows thrust. Parameters glide between frames so the pitch never
 * steps. Note for realism: a real FPV pilot wearing goggles usually hears no
 * motor sound at all, only the distant quad, so the sound can be switched off.
 */

import type { QuadParams } from '../sim/params';
import { impact as impactSound, rustle as rustleSound, type ImpactSound } from './impacts';
import { uiSound, type UiSound } from './ui';

const BLADES = 3;

export type { UiSound } from './ui';

export class MotorAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private shaft: OscillatorNode[] = [];
  private blade: OscillatorNode[] = [];
  private gains: GainNode[] = [];
  private airGain: GainNode | null = null;
  private airFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private volume = 0.6;
  private muted = false;
  private failed = false;
  /** Blades on each prop of the aircraft that is heard: the blade-pass tone is the shaft speed times this. */
  private blades = BLADES;
  /** How loud this aircraft's motors are for its size (1 for the reference five-inch). */
  private size = 1;

  get running(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** Must be called from a click or key press: browsers block audio before one. */
  start(): void {
    if (this.ctx) {
      // A refusal (an embedded page without sound permission, say) just leaves the game silent.
      void this.ctx.resume().catch(() => undefined);
      return;
    }
    if (this.failed) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    let ctx: AudioContext;
    try {
      ctx = new Ctor();
    } catch {
      this.failed = true;
      return;
    }
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    master.connect(comp).connect(ctx.destination);
    this.master = master;

    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 5200;
    tone.connect(master);
    for (let i = 0; i < 4; i++) {
      const g = ctx.createGain();
      g.gain.value = 0;
      const pan = ctx.createStereoPanner();
      pan.pan.value = i % 2 === 0 ? 0.35 : -0.35;
      const a = ctx.createOscillator();
      a.type = 'triangle';
      const b = ctx.createOscillator();
      b.type = 'sawtooth';
      const bg = ctx.createGain();
      bg.gain.value = 0.55;
      a.connect(g);
      b.connect(bg).connect(g);
      g.connect(pan).connect(tone);
      a.start();
      b.start();
      this.shaft.push(a);
      this.blade.push(b);
      this.gains.push(g);
    }

    // Broadband rush of air through the props, and wind past the airframe.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let s = 22222;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      d[i] = (s / 4294967296) * 2 - 1;
    }
    const mk = () => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.start();
      return src;
    };
    this.airFilter = ctx.createBiquadFilter();
    this.airFilter.type = 'bandpass';
    this.airFilter.Q.value = 0.7;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0;
    mk().connect(this.airFilter).connect(this.airGain).connect(master);
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 420;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    mk().connect(windFilter).connect(this.windGain).connect(master);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyMaster();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyMaster();
  }

  private applyMaster(): void {
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  /**
   * @param motorOmega rotor speeds (rad/s)
   * @param maxOmega rotor speed at full throttle (rad/s)
   * @param airspeed m/s
   * @param distance metres from the listener (0 for on-board sound)
   */
  update(motorOmega: ArrayLike<number>, maxOmega: number, airspeed: number, distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.airGain || !this.airFilter || !this.windGain) return;
    const t = ctx.currentTime;
    const far = 1 / (1 + (distance / 9) ** 2);
    let mean = 0;
    for (let i = 0; i < 4; i++) {
      const w = Math.abs(motorOmega[i] ?? 0);
      const hz = w / (2 * Math.PI);
      const level = Math.min(1, w / maxOmega);
      mean += level;
      // 30 ms glide: fast enough to follow the motors, slow enough never to click.
      this.shaft[i]!.frequency.setTargetAtTime(Math.max(20, hz), t, 0.03);
      this.blade[i]!.frequency.setTargetAtTime(Math.max(20, hz * this.blades), t, 0.03);
      this.gains[i]!.gain.setTargetAtTime(level * level * 0.085 * this.size * (0.25 + 0.75 * far), t, 0.03);
    }
    mean /= 4;
    this.airFilter.frequency.setTargetAtTime(500 + 2600 * mean, t, 0.05);
    this.airGain.gain.setTargetAtTime(mean * mean * 0.16 * this.size * far, t, 0.05);
    this.windGain.gain.setTargetAtTime(Math.min(0.3, (airspeed / 40) ** 2 * 0.3) * (distance > 0 ? 0 : 1), t, 0.1);
  }

  silence(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const g of this.gains) g.gain.setTargetAtTime(0, t, 0.05);
    this.airGain?.gain.setTargetAtTime(0, t, 0.05);
    this.windGain?.gain.setTargetAtTime(0, t, 0.05);
  }

  /** Short noise burst for an impact; `strength` 0..1. */
  thud(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 777;
    for (let i = 0; i < len; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      d[i] = ((s / 4294967296) * 2 - 1) * Math.exp(-i / (len * 0.18));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900 + 2500 * strength;
    const g = ctx.createGain();
    g.gain.value = 0.25 + 0.6 * Math.min(1, strength);
    src.connect(f).connect(g).connect(this.master);
    src.start();
  }

  /**
   * An explosion heard from `distance` metres: a crack of noise that rolls off
   * into a low rumble, quieter and duller the further away it is.
   */
  boom(distance: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const near = 1 / (1 + (distance / 60) ** 2);
    const seconds = 1.6;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 4242;
    for (let i = 0; i < len; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const t = i / len;
      d[i] = ((s / 4294967296) * 2 - 1) * (Math.exp(-t * 26) * 0.9 + Math.exp(-t * 4.5) * 0.5);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    const t0 = ctx.currentTime;
    f.frequency.setValueAtTime(600 + 5000 * near, t0);
    f.frequency.exponentialRampToValueAtTime(140, t0 + 0.9);
    const g = ctx.createGain();
    g.gain.value = 0.25 + 0.95 * near;
    src.connect(f).connect(g).connect(this.master);
    src.start();
    // The thump underneath.
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(95, t0);
    o.frequency.exponentialRampToValueAtTime(32, t0 + 0.5);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.5 * near + 0.05, t0 + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.7);
    o.connect(og).connect(this.master);
    o.start(t0);
    o.stop(t0 + 0.8);
  }

  /** Where impact sounds go: the master bus, quieter and duller with distance from the listener. */
  private heardFrom(distance: number): AudioNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    if (distance <= 0.5) return this.master;
    const g = ctx.createGain();
    g.gain.value = 1 / (1 + (distance / 14) ** 2);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = Math.max(700, 9000 / (1 + distance / 40));
    g.connect(f).connect(this.master);
    return g;
  }

  /**
   * The quad has hit something: the ground, something hard, a tree or water.
   * A light knock is a tick; a crash adds the airframe breaking.
   * @param speed closing speed (m/s)
   * @param distance metres from the listener (0 for on-board sound)
   */
  impact(surface: ImpactSound, speed: number, crash: boolean, distance = 0): void {
    const out = this.heardFrom(distance);
    if (this.ctx && out) impactSound(this.ctx, out, this.ctx.currentTime, surface, speed, crash);
  }

  /** Leaves dragging over the airframe at `speed` m/s. */
  rustle(speed: number, distance = 0): void {
    const out = this.heardFrom(distance);
    if (this.ctx && out) rustleSound(this.ctx, out, this.ctx.currentTime, Math.min(1, speed / 9));
  }

  /** A sound of the interface: a card passed, a slot opened, a part fitted or refused, a level gained. */
  ui(kind: UiSound): void {
    if (this.ctx && this.master) uiSound(this.ctx, this.master, kind);
  }

  /**
   * The aircraft whose motors are heard. The blade-pass tone follows the
   * blade count of its props, and loudness goes gently with its thrust: a
   * whoop is thin and quiet, a seven-inch full. Never called, the sound is the
   * reference five-inch's, as it always was.
   */
  setAirframe(params: QuadParams, blades = BLADES): void {
    this.blades = Math.max(2, Math.min(6, Math.round(blades)));
    this.size = Math.max(0.35, Math.min(1.3, Math.pow(params.maxThrust / 15.5, 0.3)));
  }

  /** A short tone: gate passed, objective done, warning. */
  beep(freq: number, seconds = 0.09, gain = 0.12): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.setTargetAtTime(0, t + seconds, 0.02);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + seconds + 0.2);
  }
}
