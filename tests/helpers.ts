import { Quad } from '../src/sim/quad';
import { FREESTYLE_5IN, type QuadParams } from '../src/sim/params';
import type { ControllerConfig, Sticks } from '../src/sim/controller';
import { World } from '../src/sim/world';

export const DT = 0.001;

export function flatWorld(): World {
  return new World({ flat: 0 });
}

export function makeQuad(cfg: Partial<ControllerConfig> = {}, params: QuadParams = FREESTYLE_5IN): Quad {
  const q = new Quad(params, cfg);
  return q;
}

export function sticks(throttle = 0, roll = 0, pitch = 0, yaw = 0): Sticks {
  return { throttle, roll, pitch, yaw };
}

/** Spawn in the air, armed, with motors already at a hover-ish speed. */
export function airborne(q: Quad, y = 30): void {
  q.reset(0, y, 0);
  q.armed = true;
  const hoverOmega = Math.sqrt((q.params.mass * 9.80665) / 4 / (q.params.maxThrust / q.params.maxOmega ** 2));
  q.motorOmega.fill(hoverOmega);
  q.fc.engageAirmode();
}

export function run(q: Quad, world: World, seconds: number, pilot: (t: number) => Sticks, each?: (t: number) => void): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    const t = i * DT;
    q.step(DT, pilot(t), world);
    each?.(t);
  }
}
