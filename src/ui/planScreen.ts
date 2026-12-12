/**
 * The plan screen: the map of an operation with the pilot's own route on it.
 *
 * Click to add a point, drag a point to move it, double-click one to take it
 * out. As the route changes the panel beside the map says what it costs, and
 * the route is drawn in the colour of what would happen to a drone on it: in
 * view of a sentry, inside a jammer, beyond the picture, through a wall.
 */

import { launchPoints, MAX_WAYPOINTS, PLAN_HEIGHTS, planDef, planNotes, suggestRoute, type Craft, type FlightPlan, type PlanStats } from '../game/plan';
import type { MissionDef } from '../game/missionTypes';
import { clear, h } from './dom';
import type { MapOptions, MapView } from './missionMap';

export interface PlanHost {
  def: MissionDef;
  /** "Operation 3 of 10". */
  label: string;
  plan: FlightPlan;
  craft: Craft;
  /** Name of the aircraft the figures are for. */
  craftName: string;
  /** Draw the operation's map (as flown from the chosen pad) and say how it relates to the world. */
  draw(canvas: HTMLCanvasElement, def: MissionDef, opts: MapOptions): MapView | null;
  /** What the route costs. */
  stats(plan: FlightPlan): PlanStats;
  /** The plan changed: keep it. */
  changed(plan: FlightPlan): void;
  launch(plan: FlightPlan): void;
  back(): void;
}

const ROUTE = { clear: '#ffffff', seen: '#ff4d4d', jammed: '#c03cff', far: '#ffd23c', blocked: '#ff4d4d' };
/** How near a click must be to a point to take hold of it (px). */
const GRAB = 11;
const BINGOS: [number, string][] = [
  [0, 'Off'],
  [0.3, '30 %'],
  [0.4, '40 %'],
  [0.5, '50 %'],
];

/** Draw a route over a map: coloured by what is true along it, with numbered points. Used by the plan screen and by the debrief. */
export function drawRoute(view: MapView, start: { x: number; z: number }, plan: FlightPlan, stats: PlanStats | null, handles = true): void {
  const g = view.g;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (stats && stats.samples.length > 0) {
    let px = view.toX(start.x);
    let py = view.toY(start.z);
    for (const s of stats.samples) {
      const x = view.toX(s.x);
      const y = view.toY(s.z);
      g.strokeStyle = s.blocked ? ROUTE.blocked : s.seen ? ROUTE.seen : s.jammed ? ROUTE.jammed : s.far ? ROUTE.far : ROUTE.clear;
      g.lineWidth = s.seen || s.blocked ? 3.2 : 2.2;
      g.setLineDash(s.blocked ? [2, 5] : []);
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(x, y);
      g.stroke();
      px = x;
      py = y;
    }
    g.setLineDash([]);
  } else {
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 2;
    g.setLineDash([6, 5]);
    g.beginPath();
    g.moveTo(view.toX(start.x), view.toY(start.z));
    for (const w of plan.waypoints) g.lineTo(view.toX(w.x), view.toY(w.z));
    g.stroke();
    g.setLineDash([]);
  }
  if (!handles) return;
  g.font = '700 10px ui-monospace, Menlo, Consolas, monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  plan.waypoints.forEach((w, i) => {
    const x = view.toX(w.x);
    const y = view.toY(w.z);
    g.fillStyle = '#0b1218';
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.6;
    g.beginPath();
    g.arc(x, y, 7.5, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#ffffff';
    g.fillText(String(i + 1), x, y + 0.5);
  });
  g.textAlign = 'start';
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class PlanScreen {
  readonly root: HTMLElement;
  private readonly host: PlanHost;
  private plan: FlightPlan;
  private readonly canvas: HTMLCanvasElement;
  private readonly base = document.createElement('canvas');
  private view: MapView | null = null;
  private stats: PlanStats | null = null;
  private readonly figures = h('dl', { class: 'plan-figures' });
  private readonly notes = h('ul', { class: 'plan-notes' });
  private readonly pads = h('div', { class: 'plan-pads', role: 'radiogroup', 'aria-label': 'Launch from' });
  private readonly heights = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Planned height' });
  private readonly bingos = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Turn back at' });
  private dragging = -1;
  private moved = false;
  private queued = false;
  private readonly onKey = (e: KeyboardEvent): void => this.key(e);
  private readonly onResize = (): void => this.rebase();

  constructor(host: PlanHost) {
    this.host = host;
    this.plan = { ...host.plan, waypoints: host.plan.waypoints.map((w) => ({ ...w })) };
    this.canvas = h('canvas', { class: 'opmap planmap', 'aria-label': 'Map of the operation. Click to add a point to the route.', tabindex: 0 });
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', () => (this.dragging = -1));
    c.addEventListener('dblclick', (e) => this.remove(e));
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.remove(e);
    });
    const def = host.def;
    this.root = h(
      'div',
      { class: 'screen centered' },
      h(
        'div',
        { class: 'card wide plan' },
        h('header', null, h('span', { class: 'label' }, `${host.label}  ${def.title}`), h('h2', null, 'Plan the flight'), h('p', null, 'Draw the route you mean to fly. The figures are for a drone that keeps to it.')),
        h(
          'div',
          { class: 'plan-grid' },
          h(
            'div',
            { class: 'plan-left' },
            this.canvas,
            h(
              'div',
              { class: 'legend' },
              h('span', { class: 'lg clear' }, 'Your route'),
              h('span', { class: 'lg sentry' }, 'Seen by a sentry'),
              h('span', { class: 'lg jammer' }, 'Jammed'),
              h('span', { class: 'lg far' }, 'Weak picture'),
            ),
            // What the route would run into, under the map it is drawn on.
            this.notes,
            h('p', { class: 'help' }, 'Click the map to add a point. Drag a point to move it. Double-click a point to take it out.'),
          ),
          h(
            'div',
            { class: 'plan-right' },
            launchPoints(def).length > 1 ? h('h3', null, 'Launch from') : null,
            launchPoints(def).length > 1 ? this.pads : null,
            h('h3', null, 'Height'),
            this.heights,
            h('h3', null, 'Call me home at'),
            this.bingos,
            h('h3', null, `What it costs  ·  ${host.craftName}`),
            this.figures,
            h(
              'div',
              { class: 'plan-tools' },
              h('button', { class: 'btn quiet', type: 'button', onclick: () => this.suggest() }, 'Suggested route'),
              h('button', { class: 'btn quiet', type: 'button', onclick: () => this.set({ ...this.plan, waypoints: [] }) }, 'Clear'),
            ),
          ),
        ),
        h(
          'div',
          { class: 'actions' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => host.launch(this.plan) }, 'Launch', h('small', null, 'Enter')),
          h('button', { class: 'btn quiet', type: 'button', onclick: () => host.back() }, 'Back', h('small', null, 'Esc')),
        ),
      ),
    );
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('resize', this.onResize);
    requestAnimationFrame(() => this.rebase());
    this.controls();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
  }

  /** The plan as it stands. */
  get current(): FlightPlan {
    return this.plan;
  }

  private flown(): MissionDef {
    return planDef(this.host.def, this.plan);
  }

  /** Draw the map itself afresh (it shows the chosen pad), then the route over it. */
  private rebase(): void {
    if (!this.canvas.isConnected) return;
    const w = this.canvas.clientWidth;
    const hgt = this.canvas.clientHeight;
    if (w === 0 || hgt === 0) return;
    const pads = launchPoints(this.host.def);
    // Every pad stays in the picture, so the map does not jump when another is chosen.
    const view = this.host.draw(this.base, this.flown(), { noRoute: true, include: pads.map((p) => [p.x, p.z]), size: [w, hgt] });
    if (!view) return;
    // The other pads, so they can be seen before they are chosen.
    const g = view.g;
    pads.forEach((p, i) => {
      if (i === this.plan.launch) return;
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      g.lineWidth = 1.5;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.arc(view.toX(p.x), view.toY(p.z), 8, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    });
    this.view = view;
    this.restat();
  }

  private restat(): void {
    this.stats = this.host.stats(this.plan);
    this.paint();
    this.readout();
  }

  private paint(): void {
    const view = this.view;
    if (!view) return;
    const c = this.canvas;
    if (c.width !== this.base.width || c.height !== this.base.height) {
      c.width = this.base.width;
      c.height = this.base.height;
    }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.base, 0, 0);
    const dpr = this.base.width / view.width;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawRoute({ ...view, g }, this.flown().launch, this.plan, this.stats);
  }

  private readout(): void {
    const s = this.stats;
    const def = this.host.def;
    clear(this.figures);
    clear(this.notes);
    if (!s) return;
    const row = (k: string, v: string): void => {
      this.figures.append(h('dt', null, k), h('dd', null, v));
    };
    row('Length', `${Math.round(s.length)} m`);
    row('Time', `${clock(s.seconds)} at ${Math.round(this.host.craft.cruise * 3.6)} km/h`);
    row('Battery', `${Math.round(s.battery * 100)} %`);
    if (this.flown().lookouts.length > 0) row('In view', `${Math.round(s.seenSeconds.reduce((a, b) => a + b, 0))} s`);
    row('Time limit', clock(def.timeLimit));
    for (const n of planNotes(def, this.plan, s)) this.notes.append(h('li', { class: n.kind }, n.text));
  }

  /** The choices beside the map. */
  private controls(): void {
    const seg = (row: HTMLElement, options: [number, string][], current: number, pick: (v: number) => void): void => {
      clear(row);
      for (const [v, label] of options) {
        row.append(h('button', { class: `tab${v === current ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': v === current, onclick: () => pick(v) }, label));
      }
    };
    seg(this.heights, PLAN_HEIGHTS.map((m) => [m, `${m} m`]), this.plan.height, (v) => this.set({ ...this.plan, height: v }));
    seg(this.bingos, BINGOS, this.plan.bingo, (v) => this.set({ ...this.plan, bingo: v }));
    clear(this.pads);
    launchPoints(this.host.def).forEach((p, i) => {
      this.pads.append(
        h(
          'button',
          {
            class: `pad${i === this.plan.launch ? ' on' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': i === this.plan.launch,
            onclick: () => {
              if (i === this.plan.launch) return;
              // The way home changes with the pad: a route that ended on the old pad now ends on the new one.
              const old = launchPoints(this.host.def)[this.plan.launch]!;
              const waypoints = this.plan.waypoints.map((w) => (Math.hypot(w.x - old.x, w.z - old.z) < 1 ? { x: p.x, z: p.z } : w));
              this.plan = { ...this.plan, launch: i, waypoints };
              this.host.changed(this.plan);
              this.controls();
              this.rebase();
            },
          },
          p.name,
        ),
      );
    });
  }

  private set(plan: FlightPlan): void {
    this.plan = plan;
    this.host.changed(plan);
    this.controls();
    this.restat();
  }

  private suggest(): void {
    this.set({ ...this.plan, waypoints: suggestRoute(this.host.def, this.flown().launch) });
  }

  // ----- the pointer

  private at(e: MouseEvent): { px: number; py: number } {
    const r = this.canvas.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  }

  private hit(px: number, py: number): number {
    const view = this.view;
    if (!view) return -1;
    let best = -1;
    let bestD = GRAB;
    this.plan.waypoints.forEach((w, i) => {
      const d = Math.hypot(view.toX(w.x) - px, view.toY(w.z) - py);
      if (d <= bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || !this.view) return;
    const { px, py } = this.at(e);
    this.dragging = this.hit(px, py);
    this.moved = false;
    if (this.dragging >= 0) this.canvas.setPointerCapture(e.pointerId);
    else if (this.plan.waypoints.length < MAX_WAYPOINTS) {
      this.set({ ...this.plan, waypoints: [...this.plan.waypoints, { x: this.view.fromX(px), z: this.view.fromY(py) }] });
    }
  }

  private move(e: PointerEvent): void {
    const view = this.view;
    if (!view) return;
    const { px, py } = this.at(e);
    if (this.dragging < 0) {
      this.canvas.style.cursor = this.hit(px, py) >= 0 ? 'grab' : 'crosshair';
      return;
    }
    this.moved = true;
    const w = this.plan.waypoints[this.dragging]!;
    w.x = view.fromX(Math.max(0, Math.min(view.width, px)));
    w.z = view.fromY(Math.max(0, Math.min(view.height, py)));
    // Work the figures out again at most once a frame.
    if (!this.queued) {
      this.queued = true;
      requestAnimationFrame(() => {
        this.queued = false;
        this.restat();
      });
    }
  }

  private up(e: PointerEvent): void {
    if (this.dragging < 0) return;
    this.canvas.releasePointerCapture(e.pointerId);
    this.dragging = -1;
    if (this.moved) {
      this.host.changed(this.plan);
      this.restat();
    }
  }

  private remove(e: MouseEvent): void {
    const { px, py } = this.at(e);
    const i = this.hit(px, py);
    if (i < 0) return;
    // (The first click of a double-click on empty map added a point; on a point it only took hold of it.)
    this.set({ ...this.plan, waypoints: this.plan.waypoints.filter((_, k) => k !== i) });
  }

  private key(e: KeyboardEvent): void {
    // (On a button, Enter is the button's own.)
    if (e.code === 'Enter' && document.activeElement?.tagName !== 'BUTTON') {
      e.preventDefault();
      this.host.launch(this.plan);
    } else if ((e.code === 'Backspace' || e.code === 'Delete') && this.plan.waypoints.length > 0) {
      e.preventDefault();
      this.set({ ...this.plan, waypoints: this.plan.waypoints.slice(0, -1) });
    }
  }
}
