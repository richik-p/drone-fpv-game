# Design

## Architecture at a glance

```
            ┌──────────────┐  sticks   ┌───────────────────┐ motor cmds ┌──────────────┐
 Gamepad ──▶│  input/      │──────────▶│ sim/controller    │───────────▶│ sim/quad     │
 Keyboard   │  mapping,    │           │ rates → PID →     │            │ motors,      │
            │  calibration │           │ mixer (1 kHz)     │◀───────────│ aero, body,  │
            └──────────────┘           └───────────────────┘   gyro     │ battery,     │
                                                                        │ contacts     │
                                                                        └──────┬───────┘
                                                              state (pos, quat, rpm…)
            ┌──────────────┐   events   ┌───────────────────┐                │
            │ ui/          │◀───────────│ training/         │◀───────────────┤
            │ menus, OSD,  │  metrics   │ lessons, gates,   │                │
            │ debrief      │            │ scoring, ghosts   │                ▼
            └──────────────┘            └───────────────────┘        ┌──────────────┐
                                                                     │ render/      │
                                             audio/ ◀── motor rpm ───│ world, sky,  │
                                                                     │ FPV lens     │
                                                                     └──────────────┘
```

The rule that keeps this testable: **`sim/` and `training/` never import the
renderer or the DOM.** They run unchanged under Node, which is how the unit
tests fly whole missions headlessly.

## Module map

| Path | Responsibility | Depends on |
| --- | --- | --- |
| `src/sim/rates.ts` | Betaflight Actual / Betaflight rate curves | nothing |
| `src/sim/params.ts` | Airframe presets (5" freestyle, 75 mm whoop) | nothing |
| `src/sim/controller.ts` | Rate PID, angle/horizon, RC smoothing, mixer, airmode | rates, params |
| `src/sim/battery.ts` | LiPo OCV curve, sag, consumption | params |
| `src/sim/quad.ts` | Rigid body, motors, aero, contacts, crash rules | controller, battery, world interface |
| `src/sim/world.ts` | Terrain height function, collider set, wind field (pure data + maths) | nothing |
| `src/training/metrics.ts` | Flight recorder and metric calculators | sim types |
| `src/training/lessons.ts` | Curriculum data: goals, layouts, thresholds, tips | metrics |
| `src/training/session.ts` | Runs one lesson: state machine, gate logic, scoring | lessons, metrics |
| `src/input/` | Gamepad polling, mapping wizard, calibration, keyboard sticks | DOM |
| `src/render/` | three.js scene, sky, terrain, props, gates, quad model, post | three, sim state |
| `src/audio/` | Web Audio motor synth | Web Audio |
| `src/ui/` | Menus, OSD, HUD, debrief, settings | DOM |
| `src/main.ts` | Fixed-step loop, wiring | all |

## Conventions

- **Units:** SI throughout the sim. Degrees only at the UI and in rate profiles
  (because that is what Betaflight shows pilots).
- **World frame:** three.js, +Y up. **Body frame:** +X right, +Y up (thrust), −Z forward.
- **Pilot axes** (controller, UI, metrics): roll + = right, pitch + = nose down
  (stick forward), yaw + = clockwise from above. Conversion to body rates
  happens in exactly one place (`quad.ts`).
- **Motor order:** Betaflight "props in" quad-X: 1 rear-right, 2 front-right,
  3 rear-left, 4 front-left.
- **Time:** physics `dt = 1 ms`, accumulator in `main.ts`, render interpolates.
  At most 50 ms of physics is simulated per frame so a stalled tab cannot spiral.

## Flight model

Per 1 ms step, in order:

1. **Controller.** Sticks → rate setpoint (deg/s) via the rate curve → PT2 RC
   smoothing → PID per axis (P on error, I with relax and clamp, D on
   measurement through a 110 Hz PT1, feedforward on setpoint derivative) →
   mixer. If the mix range exceeds 1 it is scaled; airmode then shifts
   collective so no motor clips. Output is four commands in `[idle, 1]`.
2. **Motors.** Target speed `ω* = cmd · ω_max · V / V_nom`; actual speed
   follows with `τ_up` or `τ_down`. Throttle is proportional to RPM, so thrust
   goes with throttle squared — the non-linear feel of a real quad.
3. **Thrust.** `T_i = k_T ω_i² · (1 − J_i / J_0) · groundEffect · propWash`,
   with advance ratio `J = v_axial / (n D)` taken at each motor (this also
   gives the aerodynamic rate damping for free).
4. **Torques.** Arm × thrust for roll and pitch; yaw from rotor drag torque
   `κ T_i` plus the reaction to rotor acceleration `J_r ω̇_i`, which is why yaw
   has a sharp initial kick and weak sustained authority.
5. **Drag.** Quadratic body drag with per-axis `C_d A`, plus linear rotor
   (H-force) drag proportional to rotor speed.
6. **Prop wash.** When the quad descends along its own thrust axis at
   0.4–1.6× the induced velocity and is not moving sideways fast enough to
   clear its wake, each motor's thrust is modulated by band-limited noise. The
   PID fights it through the motor lag, producing the real wobble.
7. **Ground effect.** Cheeseman–Bennett factor, clamped, scaled by how level
   the quad is.
8. **Battery.** Current from mechanical power over efficiency; terminal
   voltage `V = OCV(soc) − I R`; `V` feeds back into step 2.
9. **Contacts.** Ten body points against terrain and colliders. Fast contacts
   get an inelastic impulse; resting contacts get a mass-scaled spring-damper
   with Coulomb friction. Crash rules are evaluated here.
10. **Integration.** Semi-implicit Euler; quaternion updated with the exact
    exponential of the body rate.

Gains are not hand-typed per airframe. `controller.ts` computes the angular
acceleration per unit of mixer command from mass properties, then places the
closed-loop poles (natural frequency and damping) for that class of quad.

## Training model

- A **lesson** is data: spawn pose, a layout (gates, pads, zones), modifiers
  (wind, battery, link), a list of metric thresholds for bronze/silver/gold,
  and the flight mode and rates it forces or recommends.
- A **session** is a small state machine: `briefing → ready → flying →
  finished → debrief`. It owns gate sequencing and decides when the run ends.
- The **recorder** samples the flight at 50 Hz (pose, sticks, throttle,
  voltage). Metrics are pure functions of a recording, so they are unit-tested
  on synthetic flights and can be recomputed for ghosts.
- **Feedback timing:** during a run the HUD shows only what a real pilot would
  have (OSD) plus the task marker. Scores and coaching appear in the debrief.
  This follows the guidance-hypothesis finding that constant concurrent
  feedback helps in-session performance but hurts retention.

## Rendering

- three.js `WebGLRenderer` (WebGL2). WebGPU is not required; see decision D-2.
- Physical sky with a matching directional sun; the sky is baked to a PMREM
  environment map for image-based lighting.
- One shadow cascade that follows the quad, snapped to texels.
- Terrain is a deterministic height function shared by renderer and physics,
  so what you see is exactly what you collide with.
- All geometry and textures are generated in code. No downloads.
- Post chain: scene → bloom → FPV lens pass (barrel distortion, chromatic
  aberration, vignette, grain, link noise) → output transform.

## Decision log

| ID | Decision | Why | Alternatives rejected |
| --- | --- | --- | --- |
| D-1 | Browser, TypeScript, three.js, Vite | Zero-install reach (principle 4); the whole stack can be built, run and screenshot-tested in CI; physics is plain TS so it is unit-testable | Unity/Unreal: higher graphics ceiling but an install, a licence and no headless verification here |
| D-2 | WebGL2 renderer first, WebGPU later | Universal support and works in headless test browsers; nothing in the first release needs compute shaders | WebGPU-only: cuts off browsers and automated screenshots |
| D-3 | Custom rigid-body code, not a physics engine | One body; the hard part is aerodynamics and the controller, which engines do not provide; determinism and a 1 kHz step are trivial to own | Rapier / cannon-es: extra weight for features we do not use |
| D-4 | 1 kHz semi-implicit Euler | Motor lag is 30 ms and rate-loop bandwidth about 10 Hz, so 1 kHz is ample; cheap enough to run 17 steps per 60 Hz frame | RK4 at lower rate: no visible gain, harder contacts |
| D-5 | Throttle ∝ RPM (thrust ∝ throttle²) | Matches how ESCs behave and gives a realistic 25–35 % hover point | Linear thrust: easier to fly, teaches the wrong throttle hand |
| D-6 | PID gains derived from the airframe | Presets stay well tuned when parameters change; no per-quad magic numbers | Hand-tuned tables |
| D-7 | Procedural assets only | Works offline, no licences to track, small repo | Downloaded HDRIs and scans: prettier, but a runtime dependency |
| D-8 | Debrief-after-run feedback, minimal in-flight HUD | Motor-learning research on feedback and retention | Live score popups |
| D-9 | No accounts, local storage only | Principle 4; nothing in scope needs a server | Cloud saves, leaderboards (deferred) |

## Open questions

Tracked here until the research report settles them; each will become a
decision row or a requirement edit.

- Should the very first lessons use Angle mode, or go straight to Acro with
  slow rates? (Affects lesson 1–3 design.)
- How much link latency to add by default to mimic an analog or digital video
  system.
- Whether a spring-centred gamepad throttle should be remapped or left raw.
