/**
 * Fly a recorded run again from its controls.
 *
 * The simulation is deterministic: the same airframe, controller settings,
 * world and controls give the same flight, tick for tick, on the same build
 * and the same JavaScript engine. (Across engines the last digit of some
 * maths functions differs, and that grows over a flight.) This is how a
 * stored run is checked, and how pictures can be made for it later without
 * ever having uploaded any.
 *
 * The caller supplies the world as it was: the same terrain and colliders,
 * with the run's wind set on it.
 */

import type { Sticks } from '../sim/controller';
import { QUAD_PRESETS, type QuadParams } from '../sim/params';
import { Quad } from '../sim/quad';
import type { SimWorld } from '../sim/world';
import { TICK_RATE, type Run } from './run';

const TICK = 1 / TICK_RATE;

/**
 * @param each called after every tick with the number of ticks flown and the quad
 * @returns the quad as it was at the end of the run
 */
/** The aircraft a run was flown on: the build stored with it, or the reference aircraft it names. Undefined if it names none this game knows. */
export function runParams(h: Run['header']): QuadParams | undefined {
  return h.build?.params ?? QUAD_PRESETS[h.quad];
}

/**
 * The ticks at which a fresh drone was put on the pad. The state stored for
 * such a tick is of the fresh drone, but `refly` hands over the aircraft as it
 * was at the end of the tick before, which is the one being replaced. Whoever
 * compares the two, or writes a row, must leave these ticks alone.
 */
export function spawnTicks(run: Run): Set<number> {
  const out = new Set<number>();
  for (const e of run.events) if (e.type === 'spawn' && e.tick > 0) out.add(e.tick);
  return out;
}

export function refly(run: Run, world: SimWorld, params: QuadParams, each?: (ticks: number, quad: Quad) => void): Quad {
  const h = run.header;
  const quad = new Quad(params, h.controller);
  quad.battery.infinite = !h.batteryDrain;
  const sticks: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  const c = run.controls;
  const events = run.events;
  let nextControl = 0;
  let nextEvent = 0;
  for (let t = 0; t < h.ticks; t++) {
    // The frame's controls first, then whatever the game did to the quad before this tick: the order the game itself uses.
    while (nextControl < c.count && c.tick[nextControl]! <= t) {
      const o = nextControl * 4;
      sticks.roll = c.sticks[o]!;
      sticks.pitch = c.sticks[o + 1]!;
      sticks.yaw = c.sticks[o + 2]!;
      sticks.throttle = c.sticks[o + 3]!;
      quad.fc.setInputRate(c.rate[nextControl]!);
      nextControl++;
    }
    while (nextEvent < events.length && events[nextEvent]!.tick <= t) {
      const e = events[nextEvent]!;
      nextEvent++;
      if (e.type === 'spawn') {
        quad.reset(e.x, e.y, e.z, e.heading);
        quad.battery.usedMah = e.usedMah;
        quad.battery.voltage = quad.battery.openCircuit();
        quad.battery.displayVoltage = quad.battery.voltage;
      } else if (e.type === 'arm') quad.forceArm();
      else if (e.type === 'disarm') quad.disarm();
      else if (e.type === 'load') quad.load = e.kg;
    }
    quad.step(TICK, sticks, world);
    each?.(t + 1, quad);
  }
  return quad;
}
