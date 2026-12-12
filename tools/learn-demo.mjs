// Makes two things for the Python side (python/README.md) without touching the database:
//
//   <out>/parity/   reference flights from the game's own simulator, at every tick, in double precision:
//                   stick scripts in rate mode on several aircraft, in an empty world. The MuJoCo model is
//                   checked against these (python -m sticktime.parity <out>/parity).
//   <out>/learn/    a small learning dataset in exactly the layout `npm run export -- --learn` writes, from
//                   flights flown by a script. Not pilots' data: it is there so the tools can be tried and tested.
//
//   npm run learn:demo                      into ./dataset-demo (ignored by git)
//   npm run learn:demo -- --out somewhere --rate 1000
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { learnWriter } from './learn-writer.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** A 2-D float64 array in NumPy's .npy format. */
function npy64(rows, columns, data) {
  let dict = `{'descr': '<f8', 'fortran_order': False, 'shape': (${rows}, ${columns}), }`;
  const unpadded = 10 + dict.length + 1;
  dict += ' '.repeat((64 - (unpadded % 64)) % 64) + '\n';
  const head = Buffer.alloc(10);
  head.write('\x93NUMPY', 0, 'latin1');
  head[6] = 1;
  head[7] = 0;
  head.writeUInt16LE(dict.length, 8);
  return Buffer.concat([head, Buffer.from(dict, 'latin1'), Buffer.from(data.buffer, data.byteOffset, data.byteLength)]);
}

export const PARITY_COLUMNS = [
  't',
  'px', 'py', 'pz',
  'qw', 'qx', 'qy', 'qz',
  'vx', 'vy', 'vz',
  'wx', 'wy', 'wz',
  'rotor1', 'rotor2', 'rotor3', 'rotor4',
  'volts', 'used_mah',
  'act_wx', 'act_wy', 'act_wz', 'thr_req',
  'sp_wx', 'sp_wy', 'sp_wz', 'thr',
  'm1', 'm2', 'm3', 'm4',
  'wind_x', 'wind_y', 'wind_z',
  'wash', 'touching',
];

export async function main(argv) {
  const args = { out: 'dataset-demo', rate: 100 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--rate') args.rate = Number(argv[++i]);
    else throw new Error(`unknown option ${argv[i]}`);
  }
  const out = resolve(process.cwd(), args.out);
  const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const ds = await server.ssrLoadModule('/src/telemetry/dataset.ts');
    const learn = await server.ssrLoadModule('/src/telemetry/learn.ts');
    const rf = await server.ssrLoadModule('/src/telemetry/refly.ts');
    const fx = await server.ssrLoadModule('/tests/flights.ts');
    const { Quad } = await server.ssrLoadModule('/src/sim/quad.ts');
    const { FREESTYLE_5IN, TINY_WHOOP, GRAVITY } = await server.ssrLoadModule('/src/sim/params.ts');
    const parts = await server.ssrLoadModule('/src/sim/parts.ts');
    const { Quaternion, Vector3 } = await server.ssrLoadModule('three');
    const build = (await server.ssrLoadModule('/src/telemetry/build.ts')).GAME_VERSION;

    // ------------------------------------------------------------ 1. reference flights for the parity check
    const pdir = join(out, 'parity');
    mkdirSync(pdir, { recursive: true });
    /** An empty world: level ground at zero, nothing to hit, a steady wind (game axes) or none. */
    const empty = (wind = [0, 0, 0]) => ({
      heightAt: () => 0,
      normalAt: (x, z, o) => {
        o.x = 0;
        o.y = 1;
        o.z = 0;
      },
      collide: () => false,
      wind: (x, y, z, t, o) => {
        o.x = wind[0];
        o.y = wind[1];
        o.z = wind[2];
      },
    });
    const hoverOf = (p) => (Math.sqrt((p.mass * GRAVITY) / (p.motors.length * p.maxThrust)) - p.idle) / (1 - p.idle);
    const pulse = (t, at, len, v) => (t >= at && t < at + len ? v : t >= at + len && t < at + 2 * len ? -v : 0);

    /** Stick scripts. Each returns sticks for a time; `h` is the aircraft's hover throttle. */
    const scripts = {
      hover_steps: { seconds: 6, sticks: (t, h) => ({ roll: 0, pitch: 0, yaw: 0, throttle: t < 1 ? h : t < 2 ? Math.min(1, h + 0.35) : t < 3 ? Math.max(0, h - 0.15) : h }) },
      doublets: { seconds: 6, sticks: (t, h) => ({ roll: pulse(t, 0.8, 0.15, 0.3), pitch: pulse(t, 2.2, 0.15, 0.3), yaw: pulse(t, 3.6, 0.25, 0.4), throttle: h }) },
      sprint: { seconds: 7, sticks: (t, h) => ({ roll: 0, pitch: t > 0.5 && t < 0.95 ? 0.32 : t > 5 && t < 5.4 ? -0.3 : 0, yaw: 0, throttle: t > 0.9 && t < 5 ? 0.92 : h }) },
      punch_and_drop: { seconds: 6, sticks: (t, h) => ({ roll: 0, pitch: 0, yaw: 0, throttle: t < 0.5 ? h : t < 2 ? 1 : t < 4 ? 0 : 0.65 }) },
      roll_chirp: { seconds: 6, sticks: (t, h) => ({ roll: t < 0.5 ? 0 : 0.22 * Math.sin(2 * Math.PI * (0.5 + 0.7 * (t - 0.5)) * (t - 0.5)), pitch: 0, yaw: 0, throttle: h }) },
      flip: { seconds: 4, sticks: (t, h) => ({ roll: t > 1 && t < 1.55 ? 1 : 0, pitch: 0, yaw: 0, throttle: t > 0.6 && t < 1 ? Math.min(1, h + 0.4) : t >= 1 && t < 1.6 ? 0.12 : h }) },
      sag: { seconds: 12, sticks: (t, h) => ({ roll: 0.05 * Math.sin(t * 2.3), pitch: 0.05 * Math.sin(t * 1.7), yaw: 0, throttle: t < 0.5 ? h : 0.85 }) },
      near_ground: { seconds: 4, height: 0.7, sticks: (t, h) => ({ roll: 0, pitch: 0, yaw: 0, throttle: t < 0.35 ? Math.min(1, h + 0.5) : h - 0.012 + 0.02 * Math.sin(t * 3) }) },
      wind: { seconds: 5, wind: [6, 0, 2], sticks: (t, h) => ({ roll: 0, pitch: pulse(t, 1.5, 0.3, 0.15), yaw: 0, throttle: h }) },
    };
    const fleet = {
      freestyle5: FREESTYLE_5IN,
      whoop: TINY_WHOOP,
      longrange7: parts.buildQuad('longrange7', parts.stockLoadout('longrange7')).params,
      racer5: parts.buildQuad('racer5', parts.stockLoadout('racer5')).params,
    };
    const plan = [
      ...Object.keys(scripts).map((s) => ['freestyle5', s]),
      ['whoop', 'doublets'], ['whoop', 'sprint'], ['whoop', 'punch_and_drop'],
      ['longrange7', 'doublets'], ['longrange7', 'sprint'],
      ['racer5', 'doublets'], ['racer5', 'sprint'], ['racer5', 'flip'],
    ];
    const cases = [];
    const quat = new Quaternion();
    const windV = new Vector3();
    const DEG = Math.PI / 180;
    for (const [craft, name] of plan) {
      const p = fleet[craft];
      const sc = scripts[name];
      const world = empty(sc.wind);
      const q = new Quad(p, {});
      q.reset(0, sc.height ?? 300, 0, 0);
      q.forceArm();
      q.fc.engageAirmode();
      const n = sc.seconds * 1000;
      const cols = PARITY_COLUMNS.length;
      const data = new Float64Array((n + 1) * cols);
      const h = hoverOf(p);
      let washed = false;
      const write = (k) => {
        const o = k * cols;
        let c = 0;
        data[o + c++] = q.time;
        for (const v of learn.worldToEnu(q.pos.x, q.pos.y, q.pos.z)) data[o + c++] = v;
        learn.quatToRobotics(q.quat, quat);
        data[o + c++] = quat.w;
        data[o + c++] = quat.x;
        data[o + c++] = quat.y;
        data[o + c++] = quat.z;
        for (const v of learn.worldToEnu(q.vel.x, q.vel.y, q.vel.z)) data[o + c++] = v;
        for (const v of learn.bodyToFlu(q.omega.x, q.omega.y, q.omega.z)) data[o + c++] = v;
        for (let i = 0; i < 4; i++) data[o + c++] = q.motorOmega[i];
        data[o + c++] = q.battery.voltage;
        data[o + c++] = q.battery.usedMah;
        data[o + c++] = k === 0 ? 0 : q.fc.request.roll * DEG;
        data[o + c++] = k === 0 ? 0 : q.fc.request.pitch * DEG;
        data[o + c++] = k === 0 ? 0 : -q.fc.request.yaw * DEG;
        data[o + c++] = k === 0 ? 0 : q.fc.throttleRequest;
        data[o + c++] = k === 0 ? 0 : q.fc.setpoint.roll * DEG;
        data[o + c++] = k === 0 ? 0 : q.fc.setpoint.pitch * DEG;
        data[o + c++] = k === 0 ? 0 : -q.fc.setpoint.yaw * DEG;
        data[o + c++] = k === 0 ? 0 : q.fc.throttleOut;
        for (let i = 0; i < 4; i++) data[o + c++] = k === 0 ? 0 : q.fc.motorOut[i];
        world.wind(q.pos.x, q.pos.y, q.pos.z, q.time, windV);
        for (const v of learn.worldToEnu(windV.x, windV.y, windV.z)) data[o + c++] = v;
        data[o + c++] = q.propWash;
        data[o + c++] = q.onGround || q.touchingObstacle ? 1 : 0;
        if (q.propWash > 0.001) washed = true;
      };
      write(0);
      for (let k = 1; k <= n; k++) {
        q.step(0.001, sc.sticks((k - 1) * 0.001, h), world);
        write(k);
      }
      const code = craft;
      writeFileSync(join(pdir, `${craft}.json`), `${JSON.stringify(learn.aircraftCard(code, p, {}), null, 1)}\n`);
      const file = `${craft}-${name}.npy`;
      writeFileSync(join(pdir, file), npy64(n + 1, cols, data));
      cases.push({ name: `${craft}/${name}`, aircraft: `${craft}.json`, file, seconds: sc.seconds, smoothing_hz: q.fc.smoothingCutoff, airmode: true, wash: washed, lowest: Math.min(...Array.from({ length: n + 1 }, (_, k) => data[k * cols + 3])) });
    }
    writeFileSync(join(pdir, 'manifest.json'), `${JSON.stringify({ format: 1, made_by: build, tick: 0.001, columns: PARITY_COLUMNS, note: 'Row 0 is the start. Row k is the state after tick k, with the command and the motor commands of tick k; the wind is the wind the next tick flies in. World ENU, body FLU, double precision.', cases }, null, 1)}\n`);
    console.log(`parity: ${cases.length} reference flights in ${join(args.out, 'parity')}`);

    // ------------------------------------------------------------ 2. a small learning dataset from scripted flights
    const arena = new ds.Arena();
    const w = learnWriter(out, { learn, ds, rf }, arena, args.rate);
    const id = (n) => `de300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const basic = arena.mission('basic');
    const flights = [
      [fx.flyOperation(arena.world, arena.scenery, basic, { id: id(1), seconds: 240, game: build }), { pilot: 'script-a', attempt: 1 }],
      [fx.flyOperation(arena.world, arena.scenery, basic, { id: id(2), seconds: 240, sloppy: 0.5, game: build }), { pilot: 'script-b', attempt: 1 }],
      [fx.flyOperation(arena.world, arena.scenery, basic, { id: id(3), seconds: 240, sloppy: 1, game: build }), { pilot: 'script-b', attempt: 2 }],
      [fx.flyOperation(arena.world, arena.scenery, arena.mission('first-light'), { id: id(4), seconds: 200, game: build }), { pilot: 'script-a', attempt: 1 }],
      [fx.flyFree(arena.world, arena.scenery, { id: id(5), seconds: 14, game: build }), { pilot: 'script-a', attempt: 1 }],
    ];
    let kept = 0;
    for (const [run, meta] of flights) {
      const def = run.header.kind === 'operation' ? arena.mission(run.header.task) : null;
      const r = run.header.result;
      if (w.add(run, def, { id: run.header.id, ...meta, completed: r?.completed ?? false, score: r?.score ?? '', stars: r?.stars ?? '' })) kept++;
    }
    const done = w.finish(new Date().toISOString().slice(0, 10), build);
    console.log(`learn: ${kept} of ${flights.length} scripted flights at ${args.rate} rows a second, ${done.episodes} stretches, ${done.aircraft} aircraft, ${done.tasks} tasks, in ${join(args.out, 'learn')}`);
    console.log('These are flights flown by a script, for trying the tools. Pilots\' flights come from `npm run export -- --learn`.');
    return 0;
  } finally {
    await server.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e);
    process.exit(1);
  });
}
