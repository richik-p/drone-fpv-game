/**
 * The replay screen: a recorded flight played back, with a time bar, the
 * pilot's sticks, and a button to save the recording to a file.
 */

import './replay.css';
import { clock, h, TextCell } from './dom';

export interface ReplayActions {
  toggle(): void;
  /** Jump to a time (s). */
  seek(seconds: number): void;
  speed(times: number): void;
  view(): void;
  save(): void;
  back(): void;
}

export interface ReplayModel {
  time: number;
  duration: number;
  playing: boolean;
  speed: number;
  /** Ground speed (m/s), height above the ground (m). */
  groundSpeed: number;
  height: number;
  sticks: { roll: number; pitch: number; yaw: number; throttle: number };
  armed: boolean;
  crashed: boolean;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4];

export class ReplayScreen {
  readonly el: HTMLElement;
  private readonly play: HTMLButtonElement;
  private readonly playText: TextCell;
  private readonly time: TextCell;
  private readonly bar: HTMLInputElement;
  private readonly data: TextCell;
  private readonly dotL: HTMLElement;
  private readonly dotR: HTMLElement;
  private readonly speeds: HTMLButtonElement[] = [];
  private readonly saved: TextCell;
  private dragging = false;
  private lastSpeed = -1;
  private lastPlaying: boolean | null = null;

  constructor(title: string, subtitle: string, a: ReplayActions) {
    this.playText = new TextCell(h('span'));
    this.play = h('button', { class: 'btn primary rp-play', type: 'button', onclick: a.toggle, 'data-autofocus': '' }, this.playText.el, h('small', null, 'Space'));
    this.time = new TextCell(h('span', { class: 'rp-time' }));
    this.bar = h('input', { type: 'range', class: 'rp-bar', min: '0', max: '1', step: '0.02', value: '0', 'aria-label': 'Time in the flight' });
    this.bar.addEventListener('input', () => a.seek(Number(this.bar.value)));
    this.bar.addEventListener('pointerdown', () => (this.dragging = true));
    const release = (): void => {
      this.dragging = false;
    };
    this.bar.addEventListener('pointerup', release);
    this.bar.addEventListener('pointercancel', release);
    this.bar.addEventListener('blur', release);

    const speedRow = h('div', { class: 'seg rp-speed', role: 'radiogroup', 'aria-label': 'Playback speed' });
    for (const s of SPEEDS) {
      const b = h('button', { class: 'tab', type: 'button', role: 'radio', onclick: () => a.speed(s) }, `${s}x`);
      this.speeds.push(b);
      speedRow.append(b);
    }
    this.data = new TextCell(h('div', { class: 'rp-data' }));
    this.dotL = h('i');
    this.dotR = h('i');
    this.saved = new TextCell(h('span', { class: 'rp-saved', role: 'status' }));

    this.el = h(
      'div',
      { class: 'screen replay' },
      h('div', { class: 'rp-head' }, h('span', { class: 'label' }, 'Replay'), h('b', null, title), subtitle ? h('span', { class: 'rp-sub' }, subtitle) : null),
      this.data.el,
      h('div', { class: 'stickpair rp-sticks' }, h('div', { class: 'stickbox' }, this.dotL), h('div', { class: 'stickbox' }, this.dotR)),
      h(
        'div',
        { class: 'rp-panel' },
        h('div', { class: 'rp-row' }, this.play, this.time.el, this.bar),
        h(
          'div',
          { class: 'rp-row' },
          speedRow,
          h('button', { class: 'btn', type: 'button', onclick: a.view }, h('span', null, 'View'), h('small', null, 'C')),
          h('button', { class: 'btn', type: 'button', onclick: a.save }, h('span', null, 'Save to a file')),
          this.saved.el,
          h('span', { class: 'rp-gap' }),
          h('button', { class: 'btn quiet', type: 'button', onclick: a.back }, h('span', null, 'Back'), h('small', null, 'Esc')),
        ),
      ),
    );
  }

  /** A line next to the save button: what was saved, or why it could not be. */
  say(text: string): void {
    this.saved.set(text);
  }

  update(m: ReplayModel): void {
    if (m.playing !== this.lastPlaying) {
      this.lastPlaying = m.playing;
      this.playText.set(m.playing ? 'Pause' : m.time >= m.duration - 0.01 ? 'Play again' : 'Play');
    }
    this.time.set(`${clock(m.time)} / ${clock(m.duration)}`);
    if (this.bar.max !== String(m.duration)) this.bar.max = String(m.duration);
    if (!this.dragging) this.bar.value = String(m.time);
    if (m.speed !== this.lastSpeed) {
      this.lastSpeed = m.speed;
      SPEEDS.forEach((s, i) => {
        this.speeds[i]!.classList.toggle('on', s === m.speed);
        this.speeds[i]!.setAttribute('aria-checked', String(s === m.speed));
      });
    }
    const state = m.crashed ? 'CRASHED' : m.armed ? '' : 'MOTORS OFF';
    this.data.set(`${String(Math.round(m.groundSpeed * 3.6)).padStart(3, ' ')} km/h\n${m.height.toFixed(1).padStart(5, ' ')} m${state ? `\n${state}` : ''}`);
    // Mode 2, as on the flight display: left = throttle and yaw, right = pitch and roll.
    this.dotL.style.left = `${50 + m.sticks.yaw * 46}%`;
    this.dotL.style.top = `${96 - m.sticks.throttle * 92}%`;
    this.dotR.style.left = `${50 + m.sticks.roll * 46}%`;
    this.dotR.style.top = `${50 - m.sticks.pitch * 46}%`;
  }
}
