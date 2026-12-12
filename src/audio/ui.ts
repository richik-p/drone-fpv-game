/**
 * Sounds of the menus and the workshop, synthesised like every other sound in
 * the game: no samples. Each is short and unlike the others, so the ear can
 * tell a part going on from a part being refused without looking.
 */

export type UiSound = 'tick' | 'open' | 'equip' | 'locked' | 'level' | 'unlock' | 'back' | 'radio';

function tone(ctx: AudioContext, out: AudioNode, at: number, from: number, to: number, seconds: number, gain: number, type: OscillatorType = 'sine'): void {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + seconds);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + Math.min(0.006, seconds * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  o.connect(g).connect(out);
  o.start(at);
  o.stop(at + seconds + 0.02);
}

let noiseBuffer: AudioBuffer | null = null;

/** A burst of filtered noise: the click, clack and scrape of small hard things. */
function noise(ctx: AudioContext, out: AudioNode, at: number, seconds: number, gain: number, type: BiquadFilterType, freq: number, q = 1): void {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    const len = Math.floor(ctx.sampleRate * 0.25);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    let s = 90210;
    for (let i = 0; i < len; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      d[i] = (s / 2147483648 - 1) * 0.9;
    }
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  src.connect(f).connect(g).connect(out);
  // A different stretch of the noise each time, so repeated clicks are not copies.
  src.start(at, (at * 7.3) % 0.2, seconds + 0.02);
}

export function uiSound(ctx: AudioContext, out: AudioNode, kind: UiSound): void {
  const t = ctx.currentTime + 0.005;
  switch (kind) {
    case 'radio':
      // Somebody keys their radio: a click and a breath of hiss.
      noise(ctx, out, t, 0.018, 0.16, 'bandpass', 2400, 2.2);
      noise(ctx, out, t + 0.02, 0.09, 0.035, 'bandpass', 1700, 0.9);
      tone(ctx, out, t, 1250, 980, 0.03, 0.035, 'square');
      break;
    case 'tick':
      // Moving between cards: barely there.
      noise(ctx, out, t, 0.012, 0.05, 'bandpass', 3200, 3);
      break;
    case 'open':
      // A slot opens: a small rise.
      tone(ctx, out, t, 480, 760, 0.07, 0.07, 'triangle');
      noise(ctx, out, t, 0.02, 0.04, 'highpass', 3000);
      break;
    case 'back':
      tone(ctx, out, t, 640, 400, 0.075, 0.06, 'triangle');
      break;
    case 'equip':
      // A part seats: the clack of it going home, a thunk in the frame, and two clicks of a driver.
      noise(ctx, out, t, 0.03, 0.34, 'bandpass', 2100, 1.4);
      tone(ctx, out, t, 150, 62, 0.11, 0.3, 'sine');
      tone(ctx, out, t + 0.004, 900, 520, 0.035, 0.08, 'square');
      noise(ctx, out, t + 0.085, 0.009, 0.14, 'highpass', 4200);
      noise(ctx, out, t + 0.125, 0.009, 0.12, 'highpass', 4600);
      break;
    case 'locked':
      // Refused: two dull knocks.
      tone(ctx, out, t, 170, 120, 0.06, 0.16, 'square');
      tone(ctx, out, t + 0.085, 150, 100, 0.07, 0.16, 'square');
      noise(ctx, out, t, 0.02, 0.06, 'lowpass', 500);
      break;
    case 'unlock':
      // Something opened: a bright ping with a fifth over it.
      tone(ctx, out, t, 1320, 1320, 0.38, 0.09, 'sine');
      tone(ctx, out, t, 1980, 1980, 0.26, 0.035, 'sine');
      break;
    case 'level': {
      // A level: four rising notes, the last one held.
      const notes = [523.25, 659.25, 783.99, 1046.5];
      for (let i = 0; i < notes.length; i++) {
        const last = i === notes.length - 1;
        tone(ctx, out, t + i * 0.085, notes[i]!, notes[i]!, last ? 0.5 : 0.13, last ? 0.11 : 0.09, 'triangle');
      }
      tone(ctx, out, t + 3 * 0.085, 2093, 2093, 0.4, 0.03, 'sine');
      break;
    }
  }
}
