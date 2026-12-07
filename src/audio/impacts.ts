/**
 * The sounds of running into things, synthesised with Web Audio: no files.
 *
 * Each function schedules one sound on a context, into `out`, starting at
 * `t0`. They take any BaseAudioContext, so the same code that plays in the
 * game can be rendered to a buffer and inspected.
 *
 * `strength` is 0..1 throughout: how hard, how fast.
 */

export type ImpactSound = 'ground' | 'hard' | 'tree' | 'water';

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Two seconds of white noise, made once per context. */
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (buf) return buf;
  buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
  const d = buf.getChannelData(0);
  let s = 90210;
  for (let i = 0; i < d.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    d[i] = (s / 4294967296) * 2 - 1;
  }
  noiseCache.set(ctx, buf);
  return buf;
}

/** A small repeatable random stream, so a sound is the same every time for the same seed. */
function stream(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/**
 * A burst of filtered noise: the body of most of these sounds.
 * @param from where in the noise buffer to start, so two bursts do not sound identical
 */
function burst(
  ctx: BaseAudioContext,
  out: AudioNode,
  t0: number,
  o: { type: BiquadFilterType; freq: number; freqEnd?: number; q?: number; gain: number; attack?: number; decay: number; from?: number },
): void {
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = o.type;
  f.Q.value = o.q ?? 0.8;
  f.frequency.setValueAtTime(o.freq, t0);
  if (o.freqEnd !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + o.decay);
  const g = ctx.createGain();
  const attack = o.attack ?? 0.002;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + o.decay);
  src.connect(f).connect(g).connect(out);
  src.start(t0, (o.from ?? 0) % 1.5);
  src.stop(t0 + attack + o.decay + 0.05);
}

/** A pitched thump or ping that falls (or rises) in pitch as it dies. */
function tone(
  ctx: BaseAudioContext,
  out: AudioNode,
  t0: number,
  o: { type: OscillatorType; freq: number; freqEnd: number; gain: number; attack?: number; decay: number },
): void {
  const osc = ctx.createOscillator();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.freq, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + o.decay);
  const g = ctx.createGain();
  const attack = o.attack ?? 0.004;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + o.decay);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + attack + o.decay + 0.05);
}

/** Soil or grass: a dull thud with a little grit. */
export function thud(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number): void {
  const s = clamp01(strength);
  tone(ctx, out, t0, { type: 'sine', freq: 110 + 40 * s, freqEnd: 42, gain: 0.18 + 0.5 * s, decay: 0.12 + 0.12 * s });
  burst(ctx, out, t0, { type: 'lowpass', freq: 500 + 1400 * s, freqEnd: 180, gain: 0.1 + 0.35 * s, decay: 0.09 + 0.12 * s });
}

/** Concrete, steel, a vehicle: a sharp knock with a ring in it. */
export function clack(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number): void {
  const s = clamp01(strength);
  burst(ctx, out, t0, { type: 'bandpass', freq: 2400 + 1400 * s, q: 1.1, gain: 0.16 + 0.42 * s, decay: 0.035 + 0.04 * s, from: 0.3 });
  tone(ctx, out, t0, { type: 'triangle', freq: 1250, freqEnd: 1130, gain: 0.03 + 0.09 * s, attack: 0.001, decay: 0.09 + 0.1 * s });
  tone(ctx, out, t0, { type: 'sine', freq: 2890, freqEnd: 2700, gain: 0.015 + 0.05 * s, attack: 0.001, decay: 0.05 + 0.05 * s });
  tone(ctx, out, t0, { type: 'sine', freq: 150, freqEnd: 60, gain: 0.1 + 0.3 * s, decay: 0.07 + 0.06 * s });
}

/** A tree trunk: wood. Lower and shorter than concrete, no ring. */
export function knock(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number): void {
  const s = clamp01(strength);
  tone(ctx, out, t0, { type: 'triangle', freq: 310 + 60 * s, freqEnd: 150, gain: 0.14 + 0.4 * s, attack: 0.002, decay: 0.05 + 0.05 * s });
  burst(ctx, out, t0, { type: 'bandpass', freq: 900, q: 0.9, gain: 0.08 + 0.25 * s, decay: 0.03 + 0.04 * s, from: 0.7 });
}

/**
 * The quad itself breaking: props shattering in a rattle of short cracks, and
 * the motors winding down against whatever stopped them.
 */
export function crunch(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number): void {
  const s = clamp01(strength);
  const r = stream(771);
  const cracks = 3 + Math.round(5 * s);
  let t = t0;
  for (let i = 0; i < cracks; i++) {
    burst(ctx, out, t, { type: 'highpass', freq: 1800 + r() * 2600, q: 0.7, gain: (0.12 + 0.3 * s) * (1 - i / (cracks + 2)), attack: 0.001, decay: 0.012 + r() * 0.03, from: r() });
    t += 0.012 + r() * 0.045;
  }
  // A plastic rattle underneath.
  burst(ctx, out, t0 + 0.01, { type: 'bandpass', freq: 3200, freqEnd: 900, q: 1.4, gain: 0.07 + 0.2 * s, decay: 0.16 + 0.14 * s, from: 0.9 });
  // Motors stalling.
  tone(ctx, out, t0, { type: 'sawtooth', freq: 520 + 260 * s, freqEnd: 55, gain: 0.03 + 0.06 * s, attack: 0.003, decay: 0.22 + 0.12 * s });
}

/** Leaves and twigs dragging over the airframe. */
export function rustle(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number): void {
  const s = clamp01(strength);
  const r = stream(Math.floor(t0 * 1000) + 5);
  const n = 3 + Math.round(4 * s);
  let t = t0;
  for (let i = 0; i < n; i++) {
    burst(ctx, out, t, { type: 'bandpass', freq: 2600 + r() * 3800, q: 0.6, gain: (0.09 + 0.24 * s) * (0.5 + r() * 0.5), attack: 0.006 + r() * 0.012, decay: 0.035 + r() * 0.07, from: r() });
    t += 0.02 + r() * 0.05;
  }
}

/** A branch giving way: a dry crack, then a second, smaller one. */
export function crack(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number): void {
  const s = clamp01(strength);
  burst(ctx, out, t0, { type: 'highpass', freq: 1500, q: 0.6, gain: 0.2 + 0.5 * s, attack: 0.001, decay: 0.022, from: 0.15 });
  tone(ctx, out, t0, { type: 'triangle', freq: 420, freqEnd: 170, gain: 0.1 + 0.25 * s, attack: 0.001, decay: 0.045 });
  burst(ctx, out, t0 + 0.055 + 0.03 * s, { type: 'highpass', freq: 2200, q: 0.6, gain: 0.08 + 0.2 * s, attack: 0.001, decay: 0.016, from: 0.55 });
  burst(ctx, out, t0 + 0.02, { type: 'bandpass', freq: 3500, q: 0.5, gain: 0.03 + 0.08 * s, attack: 0.02, decay: 0.2 + 0.2 * s, from: 1.1 });
}

/**
 * Into the water: the slap, the hiss of spray falling back, a low plunge, and
 * if it stays under (`sunk`) a few bubbles afterwards.
 */
export function splash(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number, sunk: boolean): void {
  const s = clamp01(strength);
  burst(ctx, out, t0, { type: 'lowpass', freq: 5200, freqEnd: 1200, gain: 0.22 + 0.5 * s, attack: 0.002, decay: 0.07 + 0.05 * s, from: 0.2 });
  burst(ctx, out, t0 + 0.03, { type: 'bandpass', freq: 5200, freqEnd: 1100, q: 0.5, gain: 0.08 + 0.26 * s, attack: 0.05, decay: 0.45 + 0.6 * s, from: 0.6 });
  tone(ctx, out, t0, { type: 'sine', freq: 150 + 40 * s, freqEnd: 48, gain: 0.14 + 0.4 * s, decay: 0.16 + 0.12 * s });
  if (!sunk) return;
  // Bubbles: short blips that slide upward in pitch, thinning out.
  const r = stream(4099);
  let t = t0 + 0.35;
  for (let i = 0; i < 9; i++) {
    const f = 260 + r() * 520;
    tone(ctx, out, t, { type: 'sine', freq: f, freqEnd: f * (1.5 + r() * 0.5), gain: (0.03 + 0.05 * s) * (1 - i / 12), attack: 0.004, decay: 0.03 + r() * 0.035 });
    t += 0.06 + r() * 0.22 + i * 0.03;
  }
}

/** A light knock that broke nothing: a tick and a short scrape. */
export function tick(ctx: BaseAudioContext, out: AudioNode, t0: number, strength: number, surface: ImpactSound): void {
  const s = clamp01(strength);
  if (surface === 'ground') {
    tone(ctx, out, t0, { type: 'sine', freq: 120, freqEnd: 55, gain: 0.05 + 0.2 * s, decay: 0.06 });
    burst(ctx, out, t0, { type: 'lowpass', freq: 700, gain: 0.03 + 0.1 * s, decay: 0.05, from: 0.4 });
    return;
  }
  const bright = surface === 'tree' ? 1100 : 2800;
  burst(ctx, out, t0, { type: 'bandpass', freq: bright, q: 1.2, gain: 0.2 + 0.5 * s, attack: 0.001, decay: 0.02, from: 0.8 });
  burst(ctx, out, t0 + 0.008, { type: 'bandpass', freq: bright * 0.6, q: 0.7, gain: 0.06 + 0.16 * s, attack: 0.01, decay: 0.05 + 0.05 * s, from: 1.2 });
  tone(ctx, out, t0, { type: 'sine', freq: surface === 'tree' ? 240 : 170, freqEnd: 80, gain: 0.04 + 0.12 * s, attack: 0.002, decay: 0.04 });
}

/**
 * The whole sound of one hit.
 * @param speed closing speed (m/s)
 * @param crash the quad broke
 */
export function impact(ctx: BaseAudioContext, out: AudioNode, t0: number, surface: ImpactSound, speed: number, crash: boolean): void {
  const s = clamp01(speed / (crash ? 9 : 6));
  if (surface === 'water') {
    splash(ctx, out, t0, clamp01(speed / 10), crash);
    return;
  }
  if (!crash && speed < 1.8) {
    tick(ctx, out, t0, clamp01(speed / 1.8), surface);
    return;
  }
  if (surface === 'ground') thud(ctx, out, t0, s);
  else if (surface === 'tree') knock(ctx, out, t0, s);
  else clack(ctx, out, t0, s);
  if (crash) {
    crunch(ctx, out, t0 + 0.004, Math.max(0.35, s));
    // Breaking through a crown as well as breaking on it.
    if (surface === 'tree') crack(ctx, out, t0 + 0.01, Math.max(0.4, s));
  }
}

/** Every sound here by name, for checking them one by one. */
export const IMPACT_SOUNDS: Record<string, (ctx: BaseAudioContext, out: AudioNode, t0: number) => void> = {
  'thud (ground)': (c, o, t) => thud(c, o, t, 0.7),
  'clack (hard surface)': (c, o, t) => clack(c, o, t, 0.7),
  'knock (trunk)': (c, o, t) => knock(c, o, t, 0.7),
  'crunch (airframe)': (c, o, t) => crunch(c, o, t, 0.8),
  'rustle (leaves)': (c, o, t) => rustle(c, o, t, 0.6),
  'crack (branch)': (c, o, t) => crack(c, o, t, 0.7),
  'splash, skim': (c, o, t) => splash(c, o, t, 0.4, false),
  'splash, sunk': (c, o, t) => splash(c, o, t, 0.9, true),
  'tick (ground)': (c, o, t) => tick(c, o, t, 0.6, 'ground'),
  'tick (hard surface)': (c, o, t) => tick(c, o, t, 0.6, 'hard'),
  'tick (trunk)': (c, o, t) => tick(c, o, t, 0.6, 'tree'),
  'impact: crash on the ground': (c, o, t) => impact(c, o, t, 'ground', 9, true),
  'impact: crash on a wall': (c, o, t) => impact(c, o, t, 'hard', 7, true),
  'impact: crash in a tree': (c, o, t) => impact(c, o, t, 'tree', 11, true),
  'impact: crash in the water': (c, o, t) => impact(c, o, t, 'water', 8, true),
  'impact: light knock on a wall': (c, o, t) => impact(c, o, t, 'hard', 1.2, false),
};
