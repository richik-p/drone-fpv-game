/**
 * LiPo pack model: open-circuit voltage from state of charge, plus sag across
 * the pack's internal resistance. Sag is what makes a punch-out at the end of
 * a pack feel weak, and managing it is a real piloting skill.
 */

import type { BatteryParams } from './params';

// State of charge -> open-circuit volts per cell.
const OCV_SOC = [0, 0.03, 0.07, 0.12, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
const OCV_V = [3.2, 3.42, 3.55, 3.64, 3.71, 3.75, 3.78, 3.81, 3.86, 3.93, 4.01, 4.1, 4.2];

export function openCircuitCellVoltage(soc: number): number {
  const s = Math.max(0, Math.min(1, soc));
  for (let i = 1; i < OCV_SOC.length; i++) {
    if (s <= OCV_SOC[i]!) {
      const t = (s - OCV_SOC[i - 1]!) / (OCV_SOC[i]! - OCV_SOC[i - 1]!);
      return OCV_V[i - 1]! + (OCV_V[i]! - OCV_V[i - 1]!) * t;
    }
  }
  return OCV_V[OCV_V.length - 1]!;
}

export class Battery {
  readonly params: BatteryParams;
  /** Consumed capacity (mAh). */
  usedMah = 0;
  /** Terminal voltage under load (V). */
  voltage: number;
  /** Low-passed terminal voltage, what an OSD would show. */
  displayVoltage: number;
  current = 0;
  /** When true the pack never depletes (used by early lessons). */
  infinite = false;

  constructor(params: BatteryParams) {
    this.params = params;
    this.voltage = this.openCircuit();
    this.displayVoltage = this.voltage;
  }

  reset(): void {
    this.usedMah = 0;
    this.current = 0;
    this.voltage = this.openCircuit();
    this.displayVoltage = this.voltage;
  }

  get soc(): number {
    return Math.max(0, 1 - this.usedMah / this.params.capacityMah);
  }

  openCircuit(): number {
    return openCircuitCellVoltage(this.soc) * this.params.cells;
  }

  get cellVoltage(): number {
    return this.displayVoltage / this.params.cells;
  }

  /** Advance the pack by dt seconds drawing `current` amps. */
  step(dt: number, current: number): void {
    const soc = this.soc;
    // Internal resistance climbs as the pack empties.
    const r = this.params.resistance * (1 + 0.9 * (1 - soc) * (1 - soc));
    const ocv = this.openCircuit();
    const v = Math.max(ocv * 0.55, ocv - current * r);
    this.current = current;
    this.voltage = v;
    this.displayVoltage += (v - this.displayVoltage) * (1 - Math.exp(-dt / 0.15));
    if (!this.infinite) this.usedMah += (current * dt) / 3.6;
  }
}
