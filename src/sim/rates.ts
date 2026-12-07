/**
 * Betaflight-compatible rate curves.
 *
 * These map a stick deflection in [-1, 1] to a commanded rotation rate in deg/s.
 * The formulas mirror Betaflight's `applyActualRates` / `applyBetaflightRates`
 * (src/main/fc/rc.c) so that the numbers a pilot types here are the numbers
 * they would type into the Betaflight Configurator for their real quad.
 * Matching these is the single cheapest thing a simulator can do for transfer.
 */

export type RatesType = 'actual' | 'betaflight';

export interface AxisRates {
  /** Actual: center sensitivity (deg/s). Betaflight: RC rate (e.g. 1.0). */
  a: number;
  /** Actual: max rate (deg/s). Betaflight: super rate (0..0.99). */
  b: number;
  /** Expo 0..1 for both systems. */
  expo: number;
}

export interface RatesProfile {
  type: RatesType;
  roll: AxisRates;
  pitch: AxisRates;
  yaw: AxisRates;
}

/** Betaflight 4.3+ default: Actual rates, 70 deg/s center, 670 deg/s max, 0 expo. */
export const DEFAULT_RATES: RatesProfile = {
  type: 'actual',
  roll: { a: 70, b: 670, expo: 0 },
  pitch: { a: 70, b: 670, expo: 0 },
  yaw: { a: 70, b: 670, expo: 0 },
};

/** Slower, more forgiving rates for the first lessons. */
export const BEGINNER_RATES: RatesProfile = {
  type: 'actual',
  roll: { a: 90, b: 420, expo: 0.25 },
  pitch: { a: 90, b: 420, expo: 0.25 },
  yaw: { a: 90, b: 360, expo: 0.2 },
};

/**
 * The Easy assist. Only yaw matters (roll and pitch are angles there): a
 * gentle, nearly linear turn rate that a first-time pilot can follow.
 */
export const EASY_RATES: RatesProfile = {
  type: 'actual',
  roll: { a: 90, b: 420, expo: 0.25 },
  pitch: { a: 90, b: 420, expo: 0.25 },
  yaw: { a: 130, b: 220, expo: 0 },
};

const RC_RATE_INCREMENTAL = 14.54;

export function actualRate(stick: number, r: AxisRates): number {
  const abs = Math.abs(stick);
  const p5 = stick * stick * stick * stick * stick;
  const expof = abs * (p5 * r.expo + stick * (1 - r.expo));
  const stickMovement = Math.max(0, r.b - r.a);
  return stick * r.a + stickMovement * expof;
}

export function betaflightRate(stick: number, r: AxisRates): number {
  const abs = Math.abs(stick);
  let cmd = stick;
  if (r.expo > 0) {
    cmd = stick * abs * abs * abs * r.expo + stick * (1 - r.expo);
  }
  let rcRate = r.a;
  if (rcRate > 2) rcRate += RC_RATE_INCREMENTAL * (rcRate - 2);
  let rate = 200 * rcRate * cmd;
  if (r.b > 0) {
    const superFactor = 1 / Math.min(1, Math.max(0.01, 1 - abs * r.b));
    rate *= superFactor;
  }
  return rate;
}

/** Commanded rate in deg/s for a stick deflection in [-1, 1]. */
export function applyRates(stick: number, r: AxisRates, type: RatesType): number {
  const s = Math.max(-1, Math.min(1, stick));
  const rate = type === 'actual' ? actualRate(s, r) : betaflightRate(s, r);
  // Betaflight clamps the setpoint to +/-1998 deg/s.
  return Math.max(-1998, Math.min(1998, rate));
}

export function maxRate(r: AxisRates, type: RatesType): number {
  return applyRates(1, r, type);
}
