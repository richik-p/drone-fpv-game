/**
 * The map on a mission briefing: roads, buildings, woods and water drawn from
 * the same data the game is built from, with the mission's launch point,
 * route, targets and threats on top.
 */

import type { MapShow, MissionDef } from '../game/missionTypes';
import type { Scenery } from '../sim/map';
import { WATER_LEVEL, type World } from '../sim/world';

const COLORS = {
  ground: '#16241b',
  wood: '#0f3a22',
  water: '#1d4660',
  road: '#8b8f96',
  track: '#7a6548',
  building: '#c9ced4',
  wreck: '#6b6f74',
  launch: '#ffffff',
  route: '#ff6a00',
  tag: '#ff6a00',
  strike: '#ff4d4d',
  drop: '#35e0a1',
  sentry: '#ff4d4d',
  jammer: '#c03cff',
  text: '#e9eef2',
  dim: '#9aa8b4',
};

/** How a drawn map relates to the world: for putting more on it, and for reading a click. */
export interface MapView {
  /** Size in CSS pixels. */
  width: number;
  height: number;
  /** Pixels per metre. */
  scale: number;
  /** World (x, z) to pixels, and back. */
  toX(x: number): number;
  toY(z: number): number;
  fromX(px: number): number;
  fromY(py: number): number;
  /** The 2-D context, already scaled to CSS pixels. */
  g: CanvasRenderingContext2D;
}

export interface MapOptions {
  /** Ring this kind of thing: what a line of the briefing is talking about. */
  show?: MapShow | null;
  /** Leave the operation's own dashed route off (the plan screen draws the pilot's). */
  noRoute?: boolean;
  /** More places to keep in the picture: (x, z) pairs. */
  include?: [number, number][];
  /** Size to draw at when the canvas has none of its own yet. */
  size?: [number, number];
  /** Leave the words, the scale bar and the north arrow off: for a map too small to read them on. */
  plain?: boolean;
}

export function drawMissionMap(canvas: HTMLCanvasElement, scenery: Scenery, world: World, def: MissionDef, opts: MapOptions = {}): MapView | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || opts.size?.[0] || 420;
  const cssH = canvas.clientHeight || opts.size?.[1] || 315;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Everything the mission touches, with a margin, at the canvas's own shape.
  const xs: number[] = [def.launch.x];
  const zs: number[] = [def.launch.z];
  const include = (x: number, z: number, pad = 0): void => {
    xs.push(x - pad, x + pad);
    zs.push(z - pad, z + pad);
  };
  for (const t of def.targets) {
    include(t.x, t.z);
    if (t.path) for (const [x, z] of t.path.points) if (Math.hypot(x, z) < 900) include(x, z);
  }
  for (const s of def.stages) {
    if (s.type === 'route') for (const c of s.checkpoints) include(c.x, c.z);
    if (s.type === 'deliver') for (const d of s.drops) include(d.x, d.z);
  }
  for (const l of def.lookouts) include(l.x, l.z, l.range * 0.5);
  for (const j of def.jammers) include(j.x, j.z, j.radius);
  for (const [x, z] of opts.include ?? []) include(x, z);
  let x0 = Math.min(...xs);
  let x1 = Math.max(...xs);
  let z0 = Math.min(...zs);
  let z1 = Math.max(...zs);
  const margin = 55;
  x0 -= margin;
  x1 += margin;
  z0 -= margin;
  z1 += margin;
  const aspect = cssW / cssH;
  if ((x1 - x0) / (z1 - z0) < aspect) {
    const w = (z1 - z0) * aspect;
    const c = (x0 + x1) / 2;
    x0 = c - w / 2;
    x1 = c + w / 2;
  } else {
    const h = (x1 - x0) / aspect;
    const c = (z0 + z1) / 2;
    z0 = c - h / 2;
    z1 = c + h / 2;
  }
  const k = cssW / (x1 - x0);
  const X = (x: number): number => (x - x0) * k;
  const Y = (z: number): number => (z - z0) * k;

  g.fillStyle = COLORS.ground;
  g.fillRect(0, 0, cssW, cssH);

  // Water, from the height grid.
  const cell = Math.max(4, (x1 - x0) / 110);
  g.fillStyle = COLORS.water;
  for (let z = z0; z < z1; z += cell) {
    for (let x = x0; x < x1; x += cell) {
      if (world.heightAt(x + cell / 2, z + cell / 2) < WATER_LEVEL) g.fillRect(X(x), Y(z), cell * k + 0.6, cell * k + 0.6);
    }
  }
  // Woods: one soft dot per tree.
  g.fillStyle = COLORS.wood;
  for (const t of scenery.trees) {
    if (t.x < x0 || t.x > x1 || t.z < z0 || t.z > z1) continue;
    g.beginPath();
    g.arc(X(t.x), Y(t.z), Math.max(1.2, t.radius * k * 0.9), 0, Math.PI * 2);
    g.fill();
  }
  // Roads
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const road of scenery.warzone.roads) {
    g.strokeStyle = road.kind === 'asphalt' ? COLORS.road : COLORS.track;
    g.lineWidth = Math.max(1.5, road.width * k);
    g.beginPath();
    road.points.forEach(([x, z], i) => (i === 0 ? g.moveTo(X(x), Y(z)) : g.lineTo(X(x), Y(z))));
    g.stroke();
  }
  // Buildings: every wall-sized box as its footprint.
  g.fillStyle = COLORS.building;
  for (const b of scenery.boxes) {
    const q = b.box;
    if (q.hy < 1.2 || q.cx < x0 || q.cx > x1 || q.cz < z0 || q.cz > z1) continue;
    g.save();
    g.translate(X(q.cx), Y(q.cz));
    g.rotate(-q.yaw);
    g.fillRect(-q.hx * k, -q.hz * k, Math.max(1, q.hx * 2 * k), Math.max(1, q.hz * 2 * k));
    g.restore();
  }
  for (const c of scenery.cylinders) {
    if (c.radius < 1) continue;
    g.beginPath();
    g.arc(X(c.x), Y(c.z), c.radius * k, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = COLORS.wreck;
  for (const v of scenery.warzone.vehicles) {
    g.save();
    g.translate(X(v.x), Y(v.z));
    g.rotate(-v.heading);
    g.fillRect(-1.2 * k, -3 * k, Math.max(1.5, 2.4 * k), Math.max(2.5, 6 * k));
    g.restore();
  }

  const plain = opts.plain === true;
  const label = (text: string, x: number, y: number, color: string): void => {
    if (plain) return;
    g.font = '600 11px ui-monospace, Menlo, Consolas, monospace';
    g.textBaseline = 'middle';
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(8,13,18,0.85)';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  };

  // Threats under the route, so the route stays readable.
  for (const j of def.jammers) {
    g.fillStyle = 'rgba(192,60,255,0.16)';
    g.strokeStyle = COLORS.jammer;
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(X(j.x), Y(j.z), j.radius * k, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(192,60,255,0.4)';
    g.beginPath();
    g.arc(X(j.x), Y(j.z), j.radius * 0.3 * k, 0, Math.PI * 2);
    g.fill();
    label('JAMMER', X(j.x) + j.radius * 0.3 * k + 4, Y(j.z), COLORS.jammer);
  }
  for (const l of def.lookouts) {
    g.fillStyle = 'rgba(255,77,77,0.09)';
    g.strokeStyle = 'rgba(255,77,77,0.7)';
    g.setLineDash([4, 4]);
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(X(l.x), Y(l.z), l.range * k, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = COLORS.sentry;
    g.beginPath();
    g.arc(X(l.x), Y(l.z), 4, 0, Math.PI * 2);
    g.fill();
    label('SENTRY', X(l.x) + 7, Y(l.z), COLORS.sentry);
  }

  // Route and drops, numbered in the order they are flown.
  let n = 0;
  let px = X(def.launch.x);
  let py = Y(def.launch.z);
  const noRoute = opts.noRoute === true;
  const leg = (x: number, y: number, color: string): void => {
    if (!noRoute) {
      g.strokeStyle = color;
      g.lineWidth = 1.4;
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(x, y);
      g.stroke();
      g.setLineDash([]);
    }
    px = x;
    py = y;
  };
  for (const s of def.stages) {
    if (s.type === 'route') {
      for (const c of s.checkpoints) {
        leg(X(c.x), Y(c.z), COLORS.route);
        g.fillStyle = COLORS.route;
        g.beginPath();
        g.arc(px, py, 3.2, 0, Math.PI * 2);
        g.fill();
        n++;
      }
    } else if (s.type === 'deliver') {
      for (const d of s.drops) {
        leg(X(d.x), Y(d.z), COLORS.drop);
        g.strokeStyle = COLORS.drop;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(px, py, 6, 0, Math.PI * 2);
        g.stroke();
        label(d.label.toUpperCase(), px + 9, py, COLORS.drop);
      }
    } else if (s.type === 'return') {
      leg(X(def.launch.x), Y(def.launch.z), 'rgba(255,255,255,0.6)');
    } else {
      for (const id of s.targets) {
        const t = def.targets.find((q) => q.id === id);
        if (!t) continue;
        const color = s.type === 'strike' ? COLORS.strike : COLORS.tag;
        if (t.path) {
          g.strokeStyle = color;
          g.lineWidth = 1.6;
          g.setLineDash([2, 5]);
          g.beginPath();
          t.path.points.forEach(([x, z], i) => (i === 0 ? g.moveTo(X(x), Y(z)) : g.lineTo(X(x), Y(z))));
          g.stroke();
          g.setLineDash([]);
        }
        const tx = Math.max(8, Math.min(cssW - 8, X(t.x)));
        const ty = Math.max(8, Math.min(cssH - 8, Y(t.z)));
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(tx, ty - 6);
        g.lineTo(tx + 6, ty);
        g.lineTo(tx, ty + 6);
        g.lineTo(tx - 6, ty);
        g.closePath();
        g.fill();
        if (!t.path || id === s.targets[0]) label(t.label.toUpperCase(), tx + 9, ty, color);
      }
    }
  }
  void n;

  // Launch point: an arrow showing which way the drone faces.
  g.save();
  g.translate(X(def.launch.x), Y(def.launch.z));
  g.rotate(-def.launch.heading);
  g.fillStyle = COLORS.launch;
  g.strokeStyle = '#0b1218';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(0, -9);
  g.lineTo(6, 6);
  g.lineTo(0, 3);
  g.lineTo(-6, 6);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
  label('LAUNCH', X(def.launch.x) + 10, Y(def.launch.z) + 10, COLORS.launch);

  // Scale bar and north.
  if (!plain) {
    const bar = [50, 100, 200, 500].find((m) => m * k > 46) ?? 500;
    g.fillStyle = COLORS.text;
    g.fillRect(12, cssH - 14, bar * k, 2);
    g.fillRect(12, cssH - 18, 1.5, 6);
    g.fillRect(12 + bar * k - 1.5, cssH - 18, 1.5, 6);
    label(`${bar} m`, 16 + bar * k, cssH - 13, COLORS.text);
    label('N', cssW - 20, 14, COLORS.text);
    g.fillStyle = COLORS.text;
    g.beginPath();
    g.moveTo(cssW - 16, 22);
    g.lineTo(cssW - 11, 35);
    g.lineTo(cssW - 21, 35);
    g.closePath();
    g.fill();
  }

  // What the briefing is talking about, ringed.
  const ring = (x: number, z: number, r = 13): void => {
    const cx = Math.max(8, Math.min(cssW - 8, X(x)));
    const cy = Math.max(8, Math.min(cssH - 8, Y(z)));
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(cx, cy, r + 3, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
  };
  const show = opts.show;
  if (show === 'launch') ring(def.launch.x, def.launch.z, 15);
  else if (show === 'sentries') for (const l of def.lookouts) ring(l.x, l.z);
  else if (show === 'jammers') for (const j of def.jammers) ring(j.x, j.z);
  else if (show === 'targets') for (const t of def.targets) ring(t.x, t.z);
  else if (show === 'route' || show === 'drops') {
    for (const s of def.stages) {
      if (show === 'route' && s.type === 'route') for (const c of s.checkpoints) ring(c.x, c.z, 8);
      if (show === 'drops' && s.type === 'deliver') for (const d of s.drops) ring(d.x, d.z);
    }
  }

  return { width: cssW, height: cssH, scale: k, toX: X, toY: Y, fromX: (px) => x0 + px / k, fromY: (py) => z0 + py / k, g };
}
