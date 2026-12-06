/**
 * Read rates out of Betaflight CLI text (the output of `diff` or `dump`), so
 * a pilot can fly the simulator with exactly the rates on their quad.
 *
 * Betaflight stores Actual rates in tens of degrees per second
 * (roll_rc_rate = 7 is 70 deg/s centre sensitivity, roll_srate = 67 is
 * 670 deg/s) and expo in percent. For the older "Betaflight" rates type the
 * same three settings are RC rate, super rate and expo, each in hundredths.
 */

import { DEFAULT_RATES, type AxisRates, type RatesProfile, type RatesType } from './rates';

export interface RatesImport {
  profile: RatesProfile;
  /** Settings that were found in the text. */
  found: string[];
  /** Things the pilot should check before trusting the result. */
  warnings: string[];
}

const AXES = ['roll', 'pitch', 'yaw'] as const;

export function importBetaflightRates(text: string): RatesImport | null {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*set\s+([a-z0-9_]+)\s*=\s*([A-Za-z0-9_.-]+)/i.exec(line);
    if (m) values.set(m[1]!.toLowerCase(), m[2]!);
  }
  const found: string[] = [];
  const warnings: string[] = [];
  const num = (key: string): number | null => {
    const v = values.get(key);
    if (v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    found.push(key);
    return n;
  };

  const typeText = values.get('rates_type')?.toUpperCase();
  let type: RatesType = 'actual';
  if (typeText !== undefined) {
    found.push('rates_type');
    if (typeText === 'BETAFLIGHT') type = 'betaflight';
    else if (typeText !== 'ACTUAL') {
      warnings.push(`Rates type ${typeText} is not supported here. Only ACTUAL and BETAFLIGHT are.`);
      return { profile: structuredCloneRates(DEFAULT_RATES), found, warnings };
    }
  }

  const raw: Record<string, { rc: number | null; srate: number | null; expo: number | null }> = {};
  let any = false;
  for (const axis of AXES) {
    raw[axis] = { rc: num(`${axis}_rc_rate`), srate: num(`${axis}_srate`), expo: num(`${axis}_expo`) };
    if (raw[axis]!.rc !== null || raw[axis]!.srate !== null || raw[axis]!.expo !== null) any = true;
  }
  if (!any && typeText === undefined) return null;

  if (typeText === undefined) {
    // A `diff` leaves out settings that are at their default, including the
    // type. Actual is the default since Betaflight 4.3, but numbers copied
    // from an older quad would be Betaflight-type and fly very differently.
    const looksLegacy = AXES.some((a) => (raw[a]!.rc ?? 0) >= 40);
    if (looksLegacy) {
      type = 'betaflight';
      warnings.push(
        'No rates_type line was found and the numbers look like the older Betaflight type, so they were read that way. If your quad uses Actual rates, add the line "set rates_type = ACTUAL" and import again.',
      );
    } else {
      warnings.push('No rates_type line was found. Actual rates were assumed, which is the default since Betaflight 4.3.');
    }
  }

  const axisRates = (axis: (typeof AXES)[number]): AxisRates => {
    const r = raw[axis]!;
    if (type === 'actual') {
      const d = DEFAULT_RATES[axis];
      return {
        a: r.rc !== null ? r.rc * 10 : d.a,
        b: r.srate !== null ? r.srate * 10 : d.b,
        expo: r.expo !== null ? r.expo / 100 : d.expo,
      };
    }
    // Betaflight-type defaults: RC rate 1.00, super rate 0.70, expo 0.
    return {
      a: r.rc !== null ? r.rc / 100 : 1,
      b: r.srate !== null ? r.srate / 100 : 0.7,
      expo: r.expo !== null ? r.expo / 100 : 0,
    };
  };
  return { profile: { type, roll: axisRates('roll'), pitch: axisRates('pitch'), yaw: axisRates('yaw') }, found, warnings };
}

function structuredCloneRates(r: RatesProfile): RatesProfile {
  return { type: r.type, roll: { ...r.roll }, pitch: { ...r.pitch }, yaw: { ...r.yaw } };
}
