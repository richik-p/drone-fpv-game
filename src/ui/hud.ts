/**
 * In-flight overlay: an OSD laid out like the one a Betaflight quad puts in
 * the goggles (battery, timer, throttle, altitude, speed, warnings), plus the
 * training aids a real OSD does not have (task panel, target markers, sticks).
 */

import type { Sticks } from '../sim/controller';
import type { OpsHud, OpsMarker } from '../game/missionTypes';
import { CAST, type RadioNow } from '../game/radio';
import type { SessionHud } from '../training/types';
import './coach.css';
import type { CoachView } from '../game/tutorial';
import { clock, h, lapClock, TextCell } from './dom';
import type { MapView } from './missionMap';

export interface HudFrame {
  fpv: boolean;
  /**
   * Where the drone's own camera is pointing, in CSS pixels, when the view is
   * not through that camera (third person). Null hides the reticle there.
   */
  aim: { x: number; y: number } | null;
  /** Centre warning line: DISARMED, an arming refusal, LOW BATTERY and so on. Empty for none. */
  status: string;
  statusKind: 'info' | 'warn' | 'bad';
  volts: number;
  cellVolts: number;
  mah: number;
  /** Flight time since arming (s). */
  timer: number;
  /** Motor throttle after the throttle curve, 0..1. */
  throttle: number;
  /** Height above the ground (m). */
  altitude: number;
  /** Ground speed (m/s). */
  speed: number;
  modeText: string;
  sticks: Sticks;
  showSticks: boolean;
  fps: number;
  lowFps: boolean;
  task: SessionHud | null;
  /** Show the crash count under the task (lessons). In an operation the drones row says it. */
  countCrashes: boolean;
  toast: { text: string; kind: 'good' | 'warn' | 'bad' | 'info' } | null;
}

interface Marker {
  el: HTMLElement;
  label: TextCell;
  shown: boolean;
  off: boolean;
  kind: string;
  progress: number;
}

/** How many target markers can be on screen at once. */
export const MAX_MARKERS = 6;

export class Hud {
  readonly el: HTMLElement;
  private readonly battery: TextCell;
  private readonly batteryEl: HTMLElement;
  private readonly status: TextCell;
  private readonly statusEl: HTMLElement;
  private readonly bl: TextCell;
  private readonly bc: TextCell;
  private readonly br: TextCell;
  private readonly crosshair: HTMLElement;
  private readonly task: HTMLElement;
  private readonly taskObj: TextCell;
  private readonly taskLeft: TextCell;
  private readonly taskRight: TextCell;
  private readonly taskBar: HTMLElement;
  private readonly taskLap: TextCell;
  private readonly toast: HTMLElement;
  private readonly toastText: TextCell;
  private readonly sticks: HTMLElement;
  private readonly dotL: HTMLElement;
  private readonly dotR: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly perf: TextCell;
  private readonly markers: Marker[] = [];
  private lastStatusKind = '';
  private lastBatteryKind = '';
  private lastToastKind = '';
  private lastBar = -1;
  private aimAt = '';
  private readonly ops: HTMLElement;
  private readonly opsScore: TextCell;
  private readonly opsDrones: TextCell;
  private readonly opsTime: TextCell;
  private readonly meter: HTMLElement;
  private readonly meterFill: HTMLElement;
  private readonly meterLabel: TextCell;
  private readonly link: TextCell;
  private lastExposure = -1;
  private readonly mini: HTMLCanvasElement;
  private miniBase: HTMLCanvasElement | null = null;
  private miniView: MapView | null = null;
  private miniTick = 0;
  private readonly radio: HTMLElement;
  private readonly radioWho: TextCell;
  private readonly radioText: TextCell;
  private radioIndex = -1;
  private readonly coach: HTMLElement;
  private readonly coachStep: TextCell;
  private readonly coachPips: HTMLElement;
  private readonly coachTitle: TextCell;
  private readonly coachBody: TextCell;
  private readonly coachKeys: HTMLElement;
  private coachKey = '';

  constructor(parent: HTMLElement) {
    const cell = (cls: string) => {
      const el = h('div', { class: cls });
      return new TextCell(el);
    };
    this.battery = cell('osd tl');
    this.batteryEl = this.battery.el;
    this.status = cell('osd tc');
    this.statusEl = this.status.el;
    this.bl = cell('osd bl');
    this.bc = cell('osd bc');
    this.br = cell('osd br');
    this.crosshair = h('div', { class: 'crosshair' });

    this.taskObj = cell('obj');
    this.taskLeft = new TextCell(h('span'));
    this.taskRight = new TextCell(h('span'));
    this.taskBar = h('i');
    this.taskLap = new TextCell(h('div', { class: 'meta' }));
    this.task = h(
      'div',
      { class: 'task' },
      this.taskObj.el,
      h('div', { class: 'progress' }, this.taskBar),
      h('div', { class: 'meta' }, this.taskLeft.el, this.taskRight.el),
      this.taskLap.el,
    );

    this.mini = h('canvas', { class: 'minimap', 'aria-hidden': 'true' });
    this.mini.hidden = true;
    this.radioWho = new TextCell(h('span', { class: 'voice' }));
    this.radioText = new TextCell(h('span'));
    this.radio = h('div', { class: 'radio', role: 'status', 'aria-live': 'polite' }, this.radioWho.el, this.radioText.el);
    this.radio.hidden = true;
    this.toastText = new TextCell(h('span'));
    this.toast = h('div', { class: 'toast', role: 'status' }, this.toastText.el);

    this.dotL = h('i');
    this.dotR = h('i');
    this.sticks = h('div', { class: 'stickpair' }, h('div', { class: 'stickbox' }, this.dotL), h('div', { class: 'stickbox' }, this.dotR));

    this.hint = h('div', { class: 'hint' });
    this.perf = cell('perf');

    for (let i = 0; i < MAX_MARKERS; i++) {
      const label = new TextCell(h('span'));
      const el = h('div', { class: 'marker' }, label.el);
      el.hidden = true;
      this.markers.push({ el, label, shown: false, off: false, kind: '', progress: -1 });
    }

    // Campaign: score, drones left and time along the top; the sentry meter under them.
    this.opsScore = new TextCell(h('b'));
    this.opsDrones = new TextCell(h('span'));
    this.opsTime = new TextCell(h('span'));
    this.ops = h('div', { class: 'ops' }, h('span', null, 'SCORE ', this.opsScore.el), this.opsDrones.el, this.opsTime.el);
    this.meterFill = h('i');
    this.meterLabel = new TextCell(h('span', { class: 'lbl' }));
    this.meter = h('div', { class: 'meter' }, this.meterLabel.el, h('div', { class: 'track' }, this.meterFill));
    this.link = cell('osd link');
    this.ops.hidden = true;
    this.meter.hidden = true;
    this.link.el.hidden = true;

    // The tutorial's instruction card.
    this.coachStep = new TextCell(h('span'));
    this.coachPips = h('span', { class: 'pips' });
    this.coachTitle = new TextCell(h('h4'));
    this.coachBody = new TextCell(h('p'));
    this.coachKeys = h('div', { class: 'keys' });
    this.coach = h('div', { class: 'coach' }, h('div', { class: 'step' }, this.coachStep.el, this.coachPips), this.coachTitle.el, this.coachBody.el, this.coachKeys);
    this.coach.hidden = true;

    this.el = h(
      'div',
      { class: 'hud', 'aria-hidden': 'true' },
      ...this.markers.map((m) => m.el).reverse(),
      this.crosshair,
      this.ops,
      this.meter,
      this.link.el,
      this.batteryEl,
      this.statusEl,
      this.bl.el,
      this.bc.el,
      this.br.el,
      this.task,
      this.coach,
      this.toast,
      this.mini,
      this.radio,
      this.sticks,
      this.hint,
      this.perf.el,
    );
    this.el.hidden = true;
    this.toast.hidden = true;
    this.task.hidden = true;
    parent.append(this.el);
  }

  show(on: boolean): void {
    this.el.hidden = !on;
  }

  /**
   * The small map of an operation: a picture of it drawn once (with the
   * pilot's route on it), and how that picture relates to the world. Null to
   * take it away.
   */
  setMap(base: HTMLCanvasElement | null, view: MapView | null): void {
    this.miniBase = base;
    this.miniView = view;
    this.mini.hidden = !base || !view;
    if (base && view) {
      this.mini.width = base.width;
      this.mini.height = base.height;
      this.mini.style.width = `${view.width}px`;
      this.mini.style.height = `${view.height}px`;
      this.miniTick = 0;
    }
  }

  /** Where the drone is on the small map, and which way it points (heading: 0 faces -Z, turning left positive). */
  updateMap(x: number, z: number, heading: number): void {
    const base = this.miniBase;
    const view = this.miniView;
    if (!base || !view) return;
    // Ten times a second is plenty for a map this size.
    if (this.miniTick++ % 6 !== 0) return;
    const g = this.mini.getContext('2d');
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(base, 0, 0);
    const dpr = base.width / view.width;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const px = Math.max(5, Math.min(view.width - 5, view.toX(x)));
    const py = Math.max(5, Math.min(view.height - 5, view.toY(z)));
    g.translate(px, py);
    g.rotate(-heading);
    g.fillStyle = '#ff6a00';
    g.strokeStyle = '#0b1218';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, -8);
    g.lineTo(5.5, 6);
    g.lineTo(0, 3);
    g.lineTo(-5.5, 6);
    g.closePath();
    g.fill();
    g.stroke();
  }

  /** What is on the radio, or null for silence. */
  setRadio(now: RadioNow | null): void {
    if (!now) {
      if (!this.radio.hidden) this.radio.hidden = true;
      this.radioIndex = -1;
      return;
    }
    if (now.index === this.radioIndex) return;
    this.radioIndex = now.index;
    this.radioWho.set(CAST[now.who].name);
    this.radioWho.el.style.setProperty('--hue', String(CAST[now.who].hue));
    this.radioText.set(now.text);
    this.radio.hidden = false;
    // Start the little rise again for each new line.
    this.radio.classList.remove('in');
    void this.radio.offsetWidth;
    this.radio.classList.add('in');
  }

  /** Key hints along the bottom edge: pairs of [key, what it does]. */
  setHint(keys: [string, string][]): void {
    this.hint.replaceChildren();
    keys.forEach(([k, label], i) => {
      if (i > 0) this.hint.append('   ');
      this.hint.append(h('kbd', null, k), ` ${label}`);
    });
  }

  update(f: HudFrame): void {
    // Battery: pack voltage, per-cell voltage and capacity used, as on a real OSD.
    this.battery.set(`${f.volts.toFixed(1)}V  ${f.cellVolts.toFixed(2)}V\n${Math.round(f.mah)} mAh`);
    const bk = f.cellVolts < 3.3 ? 'bad' : f.cellVolts < 3.5 ? 'warn' : '';
    if (bk !== this.lastBatteryKind) {
      this.lastBatteryKind = bk;
      this.batteryEl.style.color = bk === 'bad' ? 'var(--bad)' : bk === 'warn' ? 'var(--warn)' : '';
    }

    this.status.set(f.status);
    if (f.statusKind !== this.lastStatusKind) {
      this.lastStatusKind = f.statusKind;
      this.statusEl.style.color = f.statusKind === 'bad' ? 'var(--bad)' : f.statusKind === 'warn' ? 'var(--warn)' : '';
      this.statusEl.classList.toggle('blink', f.statusKind === 'bad');
    }

    this.bl.set(`THR ${String(Math.round(f.throttle * 100)).padStart(3, ' ')}%\nALT ${f.altitude.toFixed(1).padStart(5, ' ')}m`);
    this.bc.set(`${clock(f.timer)}\n${f.modeText}`);
    this.br.set(`${String(Math.round(f.speed * 3.6)).padStart(3, ' ')} km/h`);
    // In first person the reticle is the middle of the picture. In third person it
    // rides wherever the drone's camera points, which is what marks a target.
    this.crosshair.hidden = !f.fpv && f.aim === null;
    if (f.fpv) {
      if (this.aimAt !== '') {
        this.aimAt = '';
        this.crosshair.style.left = '';
        this.crosshair.style.top = '';
        this.crosshair.classList.remove('aim');
      }
    } else if (f.aim) {
      const key = `${Math.round(f.aim.x)},${Math.round(f.aim.y)}`;
      if (key !== this.aimAt) {
        this.aimAt = key;
        this.crosshair.style.left = `${f.aim.x.toFixed(1)}px`;
        this.crosshair.style.top = `${f.aim.y.toFixed(1)}px`;
        this.crosshair.classList.add('aim');
      }
    }

    // Training task
    const t = f.task;
    this.task.hidden = t === null;
    if (t) {
      this.taskObj.set(t.objectiveText);
      this.taskLeft.set(t.objectiveCount > 0 ? `Step ${Math.min(t.objectiveIndex + 1, t.objectiveCount)} / ${t.objectiveCount}` : '');
      this.taskRight.set(t.progressText);
      const bar = Math.round(t.progress * 100);
      if (bar !== this.lastBar) {
        this.lastBar = bar;
        this.taskBar.style.width = `${bar}%`;
      }
      if (t.lap) {
        const parts = [`Lap ${t.lap.current} / ${t.lap.total}`];
        if (t.lap.last !== null) parts.push(`last ${lapClock(t.lap.last)}`);
        if (t.lap.best !== null) parts.push(`best ${lapClock(t.lap.best)}`);
        this.taskLap.set(parts.join('   '));
      } else {
        this.taskLap.set(t.crashes > 0 && f.countCrashes ? `Crashes ${t.crashes}` : '');
      }
    }

    // Toast
    this.toast.hidden = f.toast === null;
    if (f.toast) {
      this.toastText.set(f.toast.text);
      if (f.toast.kind !== this.lastToastKind) {
        this.lastToastKind = f.toast.kind;
        this.toast.className = `toast ${f.toast.kind}`;
      }
    }

    // Sticks, Mode 2: left = throttle and yaw, right = pitch and roll.
    this.sticks.hidden = !f.showSticks;
    if (f.showSticks) {
      const s = f.sticks;
      this.dotL.style.left = `${50 + s.yaw * 46}%`;
      this.dotL.style.top = `${96 - s.throttle * 92}%`;
      this.dotR.style.left = `${50 + s.roll * 46}%`;
      this.dotR.style.top = `${50 - s.pitch * 46}%`;
    }

    this.perf.set(f.lowFps ? `${Math.round(f.fps)} fps is too low to train on. Lower Quality in Settings.` : `${Math.round(f.fps)} fps`);
    this.perf.el.classList.toggle('warn', f.lowFps);
  }

  /**
   * Place a target marker. `x`, `y` are CSS pixels; when `onScreen` is false
   * the position has already been clamped to the edge of the view.
   * `kind` picks its colour and shape; `progress` (0..1) draws a ring filling up.
   */
  setMarker(i: number, show: boolean, x = 0, y = 0, onScreen = true, label = '', kind = 'target', progress = 0): void {
    const m = this.markers[i];
    if (!m) return;
    if (show !== m.shown) {
      m.shown = show;
      m.el.hidden = !show;
    }
    if (!show) return;
    m.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    // Near a side of the view the label hangs inward, so it is not cut off.
    const side = x < 90 ? ' at-left' : x > window.innerWidth - 90 ? ' at-right' : '';
    const key = `${kind}${onScreen ? '' : ' off'}${side}`;
    if (key !== m.kind) {
      m.kind = key;
      m.off = !onScreen;
      m.el.className = `marker k-${key}`;
    }
    const p = Math.round(progress * 50) / 50;
    if (p !== m.progress) {
      m.progress = p;
      m.el.style.setProperty('--p', String(p));
    }
    m.label.set(label);
  }

  /** The tutorial's instruction card. Null hides it. Cheap to call every frame: it redraws only when the words change. */
  setCoach(v: CoachView | null): void {
    if (!v) {
      if (this.coachKey !== '') {
        this.coachKey = '';
        this.coach.hidden = true;
      }
      return;
    }
    const key = `${v.id}|${v.title}|${v.body}|${v.keys.map((k) => k.join(':')).join(',')}`;
    if (key === this.coachKey) return;
    this.coachKey = key;
    this.coach.hidden = false;
    this.coachStep.set(v.id === 'done' ? 'Training' : `Training  ${v.index} / ${v.count}`);
    this.coachPips.replaceChildren(...Array.from({ length: v.count }, (_, i) => h('i', { class: i < v.index ? 'on' : '' })));
    this.coachTitle.set(v.title);
    this.coachBody.set(v.body);
    this.coachKeys.replaceChildren(...v.keys.map(([k, what]) => h('span', null, h('kbd', null, k), what)));
    // Restart the highlight so a new instruction catches the eye.
    this.coach.classList.remove('flash');
    void this.coach.offsetWidth;
    this.coach.classList.add('flash');
  }

  /** Campaign read-outs. Null hides them (lessons and free flight). */
  updateOps(o: OpsHud | null): void {
    this.ops.hidden = o === null;
    if (!o) {
      this.meter.hidden = true;
      this.link.el.hidden = true;
      return;
    }
    this.opsScore.set(String(o.score));
    // What is still on board is weight the pilot can feel: said next to the drones.
    this.opsDrones.set(`DRONES ${'▲'.repeat(Math.max(0, o.dronesLeft))}${'△'.repeat(Math.max(0, o.dronesTotal - o.dronesLeft))}${o.load > 0 ? `   LOAD ${Math.round(o.load * 1000)} g` : ''}`);
    this.opsTime.set(`TIME ${clock(Math.max(0, o.timeLeft))}`);
    this.opsTime.el.style.color = o.timeLeft < 20 ? 'var(--bad)' : '';

    const show = o.seen || o.exposure > 0.02;
    this.meter.hidden = !show;
    if (show) {
      const e = Math.round(o.exposure * 100);
      if (e !== this.lastExposure) {
        this.lastExposure = e;
        this.meterFill.style.width = `${e}%`;
        this.meter.classList.toggle('hot', o.exposure > 0.6);
      }
      this.meterLabel.set(o.seen ? 'SENTRY HAS YOU' : 'OUT OF SIGHT');
    }
    const weak = o.signal < 0.97;
    this.link.el.hidden = !weak;
    if (weak) {
      this.link.set(`LINK ${String(Math.round(o.signal * 100)).padStart(3, ' ')}%`);
      this.link.el.style.color = o.signal < 0.3 ? 'var(--bad)' : 'var(--warn)';
    }
  }
}

export type { OpsMarker };
