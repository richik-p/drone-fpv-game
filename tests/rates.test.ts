import { describe, expect, it } from 'vitest';
import { applyRates, DEFAULT_RATES, type AxisRates } from '../src/sim/rates';

describe('rate curves', () => {
  it('Actual rates: Betaflight default 70/670/0', () => {
    const r = DEFAULT_RATES.roll;
    expect(applyRates(0, r, 'actual')).toBe(0);
    expect(applyRates(1, r, 'actual')).toBeCloseTo(670, 6);
    expect(applyRates(-1, r, 'actual')).toBeCloseTo(-670, 6);
    // 0.5 stick: 0.5*70 + 600*(0.5*0.5) = 185
    expect(applyRates(0.5, r, 'actual')).toBeCloseTo(185, 6);
  });

  it('Actual rates: expo softens the centre without changing max', () => {
    const r: AxisRates = { a: 70, b: 670, expo: 0.5 };
    expect(applyRates(1, r, 'actual')).toBeCloseTo(670, 6);
    // 0.5*70 + 600 * 0.5 * (0.5^5*0.5 + 0.5*0.5) = 35 + 600*0.5*0.265625
    expect(applyRates(0.5, r, 'actual')).toBeCloseTo(114.6875, 4);
  });

  it('Betaflight rates: rc 1.0, super 0.7, expo 0', () => {
    const r: AxisRates = { a: 1.0, b: 0.7, expo: 0 };
    // 200 * 1.0 / (1 - 0.7) = 666.67
    expect(applyRates(1, r, 'betaflight')).toBeCloseTo(666.667, 2);
    // half stick: 100 / (1 - 0.35) = 153.85
    expect(applyRates(0.5, r, 'betaflight')).toBeCloseTo(153.846, 2);
  });

  it('is odd-symmetric and monotonic', () => {
    const r = DEFAULT_RATES.pitch;
    let prev = -Infinity;
    for (let s = -1; s <= 1.0001; s += 0.05) {
      const v = applyRates(s, r, 'actual');
      expect(v).toBeGreaterThan(prev);
      expect(applyRates(-s, r, 'actual')).toBeCloseTo(-v, 6);
      prev = v;
    }
  });
});
