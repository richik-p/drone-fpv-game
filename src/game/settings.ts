/** Pilot settings, kept in the browser's local storage. No account, no server. */

import { DEFAULT_RATES, type RatesProfile } from '../sim/rates';
import type { QualityName } from '../render/view';
import { ASSIST_ORDER, type Assist } from './missionTypes';

export interface Settings {
  rates: RatesProfile;
  /** Cap on full throttle (percent), like Betaflight's throttle limit. */
  throttleLimit: number;
  /** How much the manual throttle is flattened around the hover point (percent), like Betaflight's throttle expo. */
  throttleExpo: number;
  /** FPV camera uptilt (deg). */
  cameraTilt: number;
  /** Horizontal field of view (deg). */
  fov: number;
  /** 0 flat image .. 1 strong fisheye. */
  fisheye: number;
  quality: QualityName;
  /** Lower the quality automatically when the frame rate is too low to train on. Off once the pilot picks a quality. */
  autoQuality: boolean;
  /** Airframe used in free flight: a key of QUAD_PRESETS. */
  quad: string;
  sky: string;
  volume: number;
  sound: boolean;
  showSticks: boolean;
  /** The view flights start in: through the drone's camera, or from behind it. */
  camera: 'fpv' | 'chase';
  /** Extra video delay in the FPV view (ms). See design decision D-13. */
  linkDelay: number;
  /** Free flight only: how much the flight controller helps. */
  freeAssist: Assist;
  freeWind: number;
  freeBattery: boolean;
  /** Where free flight starts: field, village, road or roadblock. */
  freeStart: string;
  /** How much the flight controller helps in the campaign. */
  opsAssist: Assist;
  /** Show the short scenes before and after an operation. */
  scenes: boolean;
  /** Version of these settings, so a new default can be offered once to someone who already has saved settings. */
  schema: number;
}

export const DEFAULT_SETTINGS: Settings = {
  rates: DEFAULT_RATES,
  throttleLimit: 100,
  throttleExpo: 45,
  cameraTilt: 20,
  fov: 120,
  fisheye: 0.6,
  quality: 'medium',
  autoQuality: true,
  quad: 'freestyle5',
  sky: 'afternoon',
  volume: 0.6,
  sound: true,
  showSticks: true,
  camera: 'fpv',
  linkDelay: 0,
  freeAssist: 'easy',
  freeWind: 0,
  freeBattery: true,
  freeStart: 'field',
  opsAssist: 'easy',
  scenes: true,
  schema: 2,
};

const KEY = 'sticktime.settings.v1';

function cloneRates(r: RatesProfile): RatesProfile {
  return { type: r.type, roll: { ...r.roll }, pitch: { ...r.pitch }, yaw: { ...r.yaw } };
}

export function loadSettings(store: Pick<Storage, 'getItem'>): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, rates: cloneRates(DEFAULT_SETTINGS.rates) };
  try {
    const raw = store.getItem(KEY);
    if (!raw) return out;
    const saved = JSON.parse(raw) as Partial<Settings>;
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      const v = saved[k];
      if (v === undefined || v === null) continue;
      if (typeof v !== typeof DEFAULT_SETTINGS[k]) continue;
      (out as unknown as Record<string, unknown>)[k] = v;
    }
    const r = saved.rates;
    if (r && (r.type === 'actual' || r.type === 'betaflight') && r.roll && r.pitch && r.yaw) out.rates = cloneRates(r);
    else out.rates = cloneRates(DEFAULT_SETTINGS.rates);
    if (!['low', 'medium', 'high'].includes(out.quality)) out.quality = 'medium';
    out.throttleLimit = Math.max(40, Math.min(100, out.throttleLimit));
    out.throttleExpo = Math.max(0, Math.min(90, out.throttleExpo));
    if (!ASSIST_ORDER.includes(out.opsAssist)) out.opsAssist = 'easy';
    if (!ASSIST_ORDER.includes(out.freeAssist)) out.freeAssist = 'easy';
    // Settings saved before the Easy assist existed: start those pilots in it once; they can change it back.
    if (!(typeof saved.schema === 'number' && saved.schema >= 2)) {
      out.opsAssist = 'easy';
      out.freeAssist = 'easy';
    }
    out.schema = DEFAULT_SETTINGS.schema;
    if (out.camera !== 'chase') out.camera = 'fpv';
  } catch {
    /* corrupt or blocked storage: fall back to defaults */
  }
  return out;
}

export function saveSettings(store: Pick<Storage, 'setItem'>, s: Settings): void {
  try {
    store.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: settings last for this visit only */
  }
}

/** Storage that works even where localStorage is blocked (private windows, sandboxed frames). */
export function safeStorage(): Storage | { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } {
  try {
    const s = window.localStorage;
    const probe = '__sticktime_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    const mem = new Map<string, string>();
    return {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
  }
}
