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
| `src/sim/map.ts` | Where the trees, buildings and windsock stand, and their colliders | world |
| `src/sim/stepper.ts` | Turns frame time into a whole number of 1 ms physics ticks | nothing |
| `src/sim/parts.ts` | The workshop's catalogue (airframes, slots, parts, blueprints, finishes) and `buildQuad`: parts in, flight model numbers out | params |
| `src/sim/bench.ts` | The figures a build is judged by (spec sheet, seven bars, character) and the comparison behind a part card's gains and costs | params, parts |
| `src/game/workshop.ts` | Airframe experience and levels, what is open, saved builds, behind a key-value store | parts |
| `src/game/rescue.ts` | The sticks of a drone flying itself back on its GPS | controller types |
| `src/ui/workshop.ts` | The workshop screen and the panel that shows what a flight earned | DOM, workshop, bench |
| `src/render/bench.ts` | The workshop's bench: one drone on a stand, turning, with a camera that moves in on a slot | quadModel |
| `src/audio/ui.ts` | Sounds of the interface: a card passed, a slot opened, a part fitted or refused, a level gained | Web Audio |
| `src/training/types.ts` | The data contract between lessons, session, renderer and UI | nothing |
| `src/training/layout.ts` | Places a lesson's gates, pads and zones on the terrain | world |
| `src/training/recorder.ts`, `metrics.ts` | Flight recorder and metric calculators | sim types |
| `src/training/lessons.ts`, `coaching.ts` | Curriculum data: goals, layouts, thresholds, tips | types |
| `src/training/session.ts`, `tricks.ts` | Runs one lesson: state machine, gate logic, trick detection, scoring | lessons, metrics |
| `src/training/progress.ts` | Unlocks, medals and personal bests behind a key-value store | types |
| `src/sim/warzone.ts` | The war-torn part of the map: roads, ruins with named openings, wrecks, power lines, smoke sources, mission spots | world types |
| `src/game/missionTypes.ts` | Contract for the campaign: mission data, runtime state, events | world and training types |
| `src/game/mission.ts` | Runs one operation: routes, marking, strikes, deliveries, jammers, sentries, drones, scoring | sim, missionTypes |
| `src/game/missions.ts` | The seven operations, placed on the map by name | map, missionTypes |
| `src/game/campaign.ts` | Best scores, unlocking and ranks behind a key-value store | missionTypes |
| `src/render/props.ts` | Vehicles, poles, wires, mission targets and towers from boxes and cylinders | warzone, missionTypes |
| `src/render/effects.ts` | Smoke columns, fire and explosions (CPU particles) | warzone |
| `src/render/ops.ts` | A mission's objects in the scene | props, missionTypes |
| `src/ui/missionMap.ts` | The map on a mission briefing, drawn from the game's own data | map, missionTypes |
| `src/sim/ratesImport.ts` | Reads rates out of Betaflight CLI `diff` / `dump` text | rates |
| `src/input/profile.ts` | Axis maps, throttle modes, the "move this stick" mapping wizard (pure, unit-tested) | nothing |
| `src/input/manager.ts` | Gamepad API polling, saved profiles, keyboard sticks | DOM, profile |
| `src/render/view.ts` | Owns the scene and draws one frame from simulation state; quality levels and pixel budget | everything in `render/` |
| `src/render/environment.ts` | Sky, sun, image-based lighting, shadows, fog | three |
| `src/render/terrain.ts` | Ground mesh from the physics height grid, ground-cover shader, water, mountain ring | world |
| `src/render/vegetation.ts` | Trees from foliage cards, wind sway | map |
| `src/render/grass.ts` | Grass blades around the camera, sharing the ground-cover shader | world, terrain |
| `src/render/scenery.ts` | Buildings, containers, silos, windsock | map |
| `src/render/course.ts` | Gates, pads, hover zones and guidance markers of a lesson | training layout |
| `src/render/quadModel.ts` | The quad and its ghost, drawn from a build's parts when there is one; where each slot's part sits on the model | params, parts |
| `src/render/post.ts` | FPV lens model, lens/link shader, bloom, output | three |
| `src/render/textures.ts` | Procedural surface textures | three |
| `src/audio/motors.ts` | Motor and airflow sound from rotor speeds | Web Audio |
| `src/game/settings.ts` | Pilot settings and storage that cannot throw | nothing |
| `src/ui/` | Menus, briefing, debrief, settings, controller setup (`screens.ts`), in-flight OSD and task HUD (`hud.ts`) | DOM |
| `src/main.ts` | Frame loop, pose history for interpolation and video delay, arming, crash and respawn handling, screen flow | all |

## Conventions

- **Units:** SI throughout the sim. Degrees only at the UI and in rate profiles
  (because that is what Betaflight shows pilots).
- **World frame:** three.js, +Y up. **Body frame:** +X right, +Y up (thrust), −Z forward.
- **Pilot axes** (controller, UI, metrics): roll + = right, pitch + = nose down
  (stick forward), yaw + = clockwise from above. Conversion to body rates
  happens in exactly one place (`quad.ts`).
- **Motor order:** Betaflight "props in" quad-X: 1 rear-right, 2 front-right,
  3 rear-left, 4 front-left.
- **Time:** physics `dt = 1 ms`; `sim/stepper.ts` converts frame time to ticks
  and the renderer interpolates between the last two states. At most 50 ms of
  physics is simulated per frame so a stalled tab cannot spiral.
- **Headings** are radians about +Y: 0 faces −Z, positive turns left.

## Flight model

Per 1 ms step, in order:

1. **Controller.** Sticks → rate setpoint (deg/s) via the rate curve → acro
   trainer or self-levelling if the lesson uses them → RC smoothing (see
   below) → PID per axis (P on error, I with relax and clamp, D on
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
7. **Ground effect.** Thrust is multiplied by `1 + 3 (R / 4z)²`, capped at
   +35 % and scaled by how level the quad is (`R` rotor radius, `z` rotor
   height above ground). See D-11 for where the form comes from.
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

As a sanity check, the derived roll gains for the 5" preset land close to
Betaflight's stock tune: P 0.077 per rad/s against 0.083 for stock P = 45, and
D 1.3e-3 against 0.9e-3 to 1.2e-3 for stock D 30 / D-max 40. The comparison
assumes Betaflight's PID sum divided by 1000 is a fraction of motor range, as
the research notes record from the firmware source.

### Stick input, frame rate and smoothing

The browser gives one stick reading per rendered frame, so the controller
sees a staircase. Left raw, each stair kicks the motors: the airframe hardly
moves (under 0.1 deg/s of ripple) but the motors work harder and the pack
drains faster. Betaflight solves the same problem for radio links with a
third-order low-pass whose cutoff is 0.375 × the link rate; we use the same
filter, sized from the measured frame rate, with a floor of 30 Hz so a slow
frame rate cannot make the quad feel sluggish.

Measured (`tests/loop.test.ts` guards the 60 fps and 144 fps rows). Motor
step and drain use a 1.5 Hz roll-stick sweep at half throttle; drain is
relative to a stick read every millisecond. Response is the time for the
body rate to reach 90 % of a 400 deg/s step, 45 ms with no smoothing:

| Frame rate | Cutoff | Largest motor step per tick | Extra battery drain | Response to a step |
| --- | --- | --- | --- | --- |
| 144 fps | 54 Hz | 0.44 % of range | +0.2 % | 45 ms |
| 60 fps | 30 Hz (floor) | 0.67 % | +1.2 % | 47 ms |
| 30 fps | 30 Hz (floor) | 1.7 % | +6.6 % | 47 ms |
| *30 fps, no smoothing* | – | *26 %* | *+12.2 %* | *45 ms* |
| *60 fps, no smoothing* | – | *13 %* | *+7.7 %* | *45 ms* |

So smoothing costs about 2 ms and removes almost all of the roughness.
Sampling itself adds up to one frame of delay (16.7 ms at 60 fps, 33 ms at
30 fps) before the controller sees a stick move at all, which no filter can
remove. The game warns below 50 fps for that reason.

### What the controller leaves out

These Betaflight features are deliberately not modelled. In the firmware each
one works around a problem this simulation does not have (sensor noise, frame
resonance, radio jitter) or one that the tests show does not appear here:

| Feature | Why it is absent |
| --- | --- |
| Gyro low-pass, notch and RPM filters | The simulated gyro is noise-free |
| TPA (less D at high throttle) | Step tests at 25–100 % throttle show no oscillation (rate ripple under 0.3 deg/s) |
| D-max | Same; one fixed D is enough without noise |
| Anti-gravity | Throttle punches hold attitude within the test limits without it |
| Feedforward boost, jitter reduction, averaging | Inputs are already smoothed; no radio jitter exists |
| Dynamic idle | Motor idle is ideal; no desync to prevent |
| Thrust linearisation | Off by default in Betaflight too (`thrust_linear = 0`) |
| Voltage sag compensation | Off by default in Betaflight too, and its absence is what makes sag teachable |

Consequence worth stating: the simulated quad is a **well-tuned** quad. It
will not teach a pilot what a badly tuned or noisy one feels like.

## Where the numbers come from

The research behind this project could mostly not open primary sources (see
`reports/`). Each number therefore carries one of three labels:

| Label | Meaning | Examples |
| --- | --- | --- |
| **Firmware / docs** | Read from the Betaflight source or betaflight.com | Actual-rates formula and 70 / 670 / 0 defaults; motor order; PID sum limits 500 / 400; I-term relax 15 Hz; RC smoothing 0.375 × rate, PT3; airmode start 25 %; arming limits (throttle under 5 %, tilt under 25°); battery warning 3.5 V and minimum 3.3 V per cell; idle 5.5 % |
| **Estimate** | A typical value for the class, chosen by us, checked only through behaviour | Every airframe number in `params.ts`; drag areas; prop wash model; contact stiffness; crash thresholds; battery resistance; acro-trainer wall gain |
| **Recalled** | A published form remembered but not re-read | Ground-effect formula (Cheeseman–Bennett); thrust falling linearly with advance ratio |

What the estimates are held to is behaviour a pilot would recognise, and
those bands are themselves our estimates of typical real quads: hover at
25–35 % throttle, thrust-to-weight 8–10, top speed 130–170 km/h, 90 % rate
response in under 80 ms, and the flight times in R-7.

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
- **Acro from lesson one.** The first lessons fly in acro with a tilt limit
  (the acro trainer) that widens and then disappears: 25°, 45°, off. Angle
  and Horizon exist as settings for free flight but no lesson depends on
  them (D-12).
- **Pass standards** are criteria, not hours: each lesson's medals come from
  measured thresholds, and stages unlock on passing the one before.

## Rendering

- three.js `WebGLRenderer` (WebGL2). WebGPU is not required; see decision D-2.
- Physical sky with a matching directional sun; the sky is baked to a PMREM
  environment map for image-based lighting. The sun is much stronger than the
  sky light, as outdoors, so shadows read.
- One shadow cascade that follows the quad, snapped to texels.
- Terrain is a deterministic height function shared by renderer and physics,
  so what you see is exactly what you collide with. Its colour comes from one
  shader function of position, slope and height (grass, mown field, bare
  earth, rock, sand).
- Trees are trunks and limbs carrying alpha-tested leaf and needle cards from
  one procedurally drawn atlas; crowns are lit with normals that point away
  from the middle of the crown. Their proportions follow the tree colliders.
- Grass is instanced blades on two tiles that wrap around the camera. Each
  blade calls the same ground-cover function as the terrain and reads the
  physics height grid, so it grows only where the ground is painted as grass
  and stands on the surface (D-15).
- All geometry and textures are generated in code. No downloads.
- Post chain: scene → bloom → FPV lens pass (lens curve, chromatic
  aberration, vignette, grain, link noise) → output transform.
- Three quality levels set shadow size, anti-aliasing, tree detail range,
  grass density and a cap on rendered pixels (D-16).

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
| D-10 | Stick smoothing is a PT3 at 0.375 × frame rate, floored at 30 Hz and capped at 120 Hz | Betaflight's own rule for radio links, applied to the browser's once-per-frame input. The floor is our addition: the pure rule costs an extra 5 ms at 60 fps and 12 ms at 30 fps for no benefit a pilot can feel | Fixed 45 Hz (drain +8.8 % at 30 fps); no smoothing (motor kicks up to 26 % of range at 30 fps); pure 0.375 rule (laggy at low frame rates) |
| D-11 | Ground effect is `1 + 3 (R/4z)²`, capped at +35 % | Keeps the height dependence of the textbook single-rotor result while matching the stronger effect reported for small quads. The gain of 3 and the cap are estimates; the form is recalled, not re-read | The first implementation, an invented exponential with no source; plain Cheeseman–Bennett (too weak at quad scale according to the notes) |
| D-12 | Teach acro from the first lesson, with a fading tilt limit | Practitioner guidance read in full: "nearly all serious FPV pilots fly Acro mode", learn it in the simulator first; Betaflight's acro trainer exists for exactly this ("start with a small angle limit and progressively increase"). Starting in Angle builds a self-levelling habit that must be unlearned | Angle-first lessons |
| D-13 | Video-link delay is off by default and selectable: analog 20 ms, digital 28 ms, digital at 60 fps 44 ms | Those are one reviewer's 2026 bench measurements (oscarliang.com), not ours. A browser already adds display delay we cannot measure, so adding more by default would over-penalise; the link drills turn it on | Always-on delay |
| D-14 | Throttle has two input modes: full travel (radios) and centre-up (spring-loaded gamepad sticks: centre = 0 %, top = 100 %) | A sprung stick cannot rest at zero throttle. Centre-up is labelled a compromise in the UI because it halves resolution and trains the wrong resting position | Forcing full travel on gamepads (cannot hold zero) |
| D-15 | Vegetation is alpha-tested cards and instanced blades that share the terrain's ground-cover shader function | The first trees were flat-shaded cones and blobs, which failed R-20 on sight. Cards over a drawn atlas give leaf-level detail for a few hundred triangles a tree. Sharing one function between ground and grass means blades cannot grow on rock, sand or a landing pad, and take the colour of the ground under them | Downloaded tree models (breaks D-7); impostor billboards only (flat up close, and FPV flies close) |
| D-16 | Frame rate comes before detail: default quality is medium, each level caps rendered pixels, and quality steps down by itself when the frame rate stays under 50 fps, unless the pilot picked a level | A trainer at a low frame rate teaches the wrong timing (see "Stick input, frame rate and smoothing"). Without a cap, a high-DPI laptop would render several times the pixels it needs. Frame rate on real hardware has not been measured here, so the game has to protect itself | Fixed high quality; automatic stepping up as well (risks hunting) |
| D-17 | The mapping wizard works out stick travel after all sticks are identified, and uses the longer side for both when one side is clearly shorter | Found by driving the wizard with a simulated radio: a sweep that missed one corner left roll at half travel on that side. Sprung sticks are close to symmetric, so the longer excursion is the better estimate of both | Asking the pilot to repeat the sweep (more steps, same failure if they miss again) |
| D-18 | Ship as a static site and as one self-contained HTML file | The single file opens from disk with a double-click and can be published as one document; nothing is fetched at run time (D-7) | Requiring a server |
| D-19 | The campaign is fiction with fixed content limits: no real conflict, nobody modelled, targets are equipment, no real weapons data or tactics | The owner asked for a war game. A game about a drone in a ruined valley is ordinary game material; a tool that teaches real attack technique is not something this project should be. The limits are written into requirements.md so later changes are held to them | Refusing the theme outright (not what was asked, and not necessary); modelling real systems (crosses the line) |
| D-20 | Missions run on their own engine (`game/mission.ts`), not on the lesson session, but hand the HUD and course renderer the same data shapes | Lessons score how well you fly; missions score what you got done, with lives and threats. One state machine doing both would be all special cases. Sharing `SessionHud` and `ResolvedLayout` means the HUD task panel, markers, pads and checkpoint rings are reused as they are | Extending the lesson objectives with mission types |
| D-21 | Flight assist is the pilot's choice per operation and multiplies the score: self-levelling x1, acro with a tilt limit x1.25, full acro x1.5 | "More like a game" has to include people who cannot yet fly acro, or the campaign is closed to most players. The multiplier keeps the pull toward flying properly, and the flight school is one click away | Acro only (unplayable on a keyboard); a single mode with no incentive |
| D-22 | Roads, yards, burns and craters are painted into one map-sized mask texture that the ground-cover function reads | The ground and the grass already share that function (D-15), so one extra lookup keeps blades off the tarmac and darkens the ground under a wreck with no new geometry. Edges are drawn soft and thresholded in the shader, which gives a line finer than a texel | Road meshes laid on the terrain (z-fighting, and grass would grow through them) |
| D-23 | Buildings are assembled from wall pieces around real openings, and the openings are recorded by name | A quad can fly through a window only if the collider has the same hole as the picture. Naming the openings lets a mission put a marker "in the archway" and lets a test fly the tunnel | Solid boxes with painted windows |
| D-24 | Sentries need line of sight through the same colliders the quad hits; exposure builds while seen and drains when hidden | It makes terrain, buildings and trees matter, which is the reason to have them, and it rewards low covered flying, which is a real FPV skill. It is a game rule: no real sensor or weapon is modelled | A radar ceiling (ignores cover); instant detection (no room to recover) |
| D-25 | Third-person view: the camera sits 0.85 m behind and 0.3 m above the drone (further back with speed), turns with the drone's heading only, and stays level; it is pulled in when ground or a collider is between it and the drone. A ring on screen shows where the drone's own camera points | The owner asked to see the drone, as in third-person drone views in other games. Following heading but not roll or pitch lets the player see the drone tilt, which is the point of the view. The ring is needed because marking still uses the drone's camera axis. First person stays the default: it is the view a real FPV pilot has, and the skill-transfer argument is about that view only | Camera rigidly fixed to the airframe (the drone never appears to tilt, the horizon rolls instead); a loose spring follow (lags badly in fast turns) |
| D-26 | Easy assist = height hold on top of self-levelling. Two loops in the flight controller: height error to wanted vertical speed, vertical speed error to thrust at the present tilt. Stick at rest holds; it latches "landed" on touchdown so a bounce is not turned into a hover; while holding it keeps 1.2 m above the ground under and up to 1.5 s ahead of the drone | The owner could not hover: the hover point is at 29 percent throttle and a few percent either side is a strong climb or sink. On a keyboard that is close to impossible. Height hold removes the one skill that blocks everything else, and what it leaves (heading, speed, position, judging gaps) is what the operations are about. It is a game aid; the flight school keeps the real throttle | Lowering the thrust-to-weight ratio (falsifies the airframe and every lesson); a "hover button"; holding height above ground everywhere (the drone would dive into the lake bed and drop off roofs) |
| D-27 | Easy is the default for operations and free flight, and is switched on once for pilots whose saved settings predate it | A new player meets the easiest thing first and moves up for a better score (no bonus in Easy, then x1.1, x1.25, x1.5; a penalty for Easy was tried in the data and dropped before anyone saw it, because a first-time pilot should not meet a minus sign on their first score sheet). The owner already had saved settings, so a default alone would not have reached them | Asking on first run (one more screen before flying) |
| D-28 | The tutorial is an ordinary mission flagged `tutorial`, with a coach on top that reads the flight's state and picks the instruction | No second flow to maintain: markers, landing rule, lost drones, scoring and the after-action screen are the campaign's own. The coach is pure logic and unit-tested | A scripted sequence with its own states (duplicates the mission engine); a text page before flying (the owner asked for less text) |
| D-29 | Landing help in Easy: below 3 m, while the descent is held, the controller tilts against the speed over the ground (7 degrees per m/s, at most 22), fades the pilot's own tilt out, and limits the sink rate to 0.7 m/s plus 1.1 per metre of height. It looks for a roof or floor under the drone as well as the ground | A beginner lands while still moving, and a quad that touches down at speed with idle motors trips over its own feet: the worker who built the crash effects saw a `flipped` crash in a plain Easy landing. Landing is the last step of the tutorial, so it has to work first time | Braking on the ground after touchdown (attitude control against friction tips it more); refusing to land while moving |
| D-30 | Water: a drone is lost when its underside is more than 4.5 cm under, or it first touches faster than 9 m/s, or it is sinking faster than 3 m/s. A touch at speed below that planes and carries on. The wreck keeps 12 percent of its weight and is damped hard, so it sinks at about 0.4 m/s. For the pilot and for height hold, height is measured from the water where the lake bed is below it | A quad that goes into water stops; one that kisses the surface at speed in level flight can get away with it, and that is worth keeping because it is fun. The numbers were chosen by trying them: they are game rules, not hydrodynamics | Any touch is a crash (punishes low passes that did nothing wrong); full buoyancy simulation |
| D-31 | Trees: the trunk, and a thinner stem up into the crown, are hard. Crown capsules are flagged soft and tagged with their tree. `World.collide` still reports them (sentries, clearance tests and the chase camera see a crown as solid); only the quad's own contacts ask for hard things only, and read the foliage density separately. Density rises to full at half the crown radius; drag and random knocks scale with it; the drone breaks above 10 m/s in foliage, or deeper than 60 percent of the radius above 3.5 m/s | Leaves give, branches do not. A clipped crown should cost speed and nerve, not the drone. Keeping crowns in the default query meant no mission rule or test had to change | Removing crowns from the colliders (sentries would see through trees); a soft spring (the drone bounces off leaves) |
| D-32 | Crash feedback is driven by events the quad reports (`impact`, `brush`, `splash`, with position, speed and surface), not by the renderer guessing. The game turns each into debris, dust or sparks, leaves or a splash, a sound chosen by surface, picture noise and shake. The picture dies 0.3 s after a hit harder than 9 m/s and 0.9 s after going under; softer crashes leave a torn picture from the wreck | The simulation is the only part that knows what was hit and how hard. One list of events keeps pictures and sound in step, and can be tested without a browser | Detecting crashes in the renderer from the pose (cannot tell a tree from a wall) |
| D-33 | Marking checks line of sight up to the point where the line meets the target's own box | It used to stop a fixed 3 m short of the target's centre, so that the target's own (solid) box did not block the view. A thin wall inside those 3 m then went unseen, and 5 to 16 percent of accepted views of an indoor target went through a wall. Found by the tests written for the indoor missions | Leaving it and keeping indoor targets away from walls (the next mission would have hit it again) |
| D-34 | Menus: the title screen holds only the name, the rank and buttons. The two lists moved to their own screens; the controller advice and everything explanatory moved to "How it works". Buttons are cut-corner panels with tracked uppercase labels, an index and one accent bar, in the existing colours | The owner asked for less text and stronger buttons with the same serious tone. An instrument-panel look carries that without new colours or motion | A card grid with pictures (more to load and to keep in step with the missions); an animated title (not serious) |
| D-35 | A recording is two tracks and a list of events: controls at every change with the tick they apply from, state at 50 Hz, and the things done to the quad from outside the simulation. The game rounds the sticks to 32-bit floats and the input rate to whole hertz before the simulation sees them, so the recording holds exactly what was flown | "Flying from state" needs state and action pairs; "how people learn" needs every attempt, labelled. Exact controls make the run verifiable and let pictures be rendered later without uploading any. The rounding is far below anything a pilot can feel and is the price of bit-exact reproduction | Recording state only (cannot be verified or re-rendered); recording 64-bit controls (larger, no gain); running the mission logic again on replay (events are simpler and enough) |
| D-36 | Replay plays the stored state track, not a re-simulation | It still works when the flight model has changed since, and on any browser (JavaScript engines differ in the last digit of some maths functions, so a re-simulation is exact only on the engine that flew it) | Re-simulating for replay (breaks on the next physics change) |
| D-37 | Hosted Postgres (Supabase) talked to from the browser over its REST interface with `fetch`; no client library, no server of ours. What the public key may do is decided by row level security in the database, and that script is tested in a real Postgres on every run of the tests | The game is a static page. The access rules are the whole security of the dataset, so they are code under test, not settings clicked in a dashboard. Three `fetch` calls do not need a 100 kB library | Supabase's JavaScript client (weight, and its upsert-style helpers assume a right to read that the key must not have); our own API server (something to run and pay for) |
| D-38 | The username is the account, with no password: a plain insert, where "duplicate" means "welcome back" | The owner asked for a name and nothing else, and a study wants one pilot's attempts kept together across machines. Anyone who knows a name can fly under it; accepted for a recruited group, and written down in the plan | Anonymous browser identity (splits one person over two machines); a password or PIN (asked not to) |
| D-39 | Flights are queued in the browser and sent from the queue; only a row the database rejects as malformed is ever dropped | Research data should not depend on the connection at the moment a flight ends, nor on the database being set up before the game was. A queue also makes "sent" a fact that can be shown to the pilot | Sending straight from the after-action screen (lost on any failure) |
| D-40 | The export is a command on the lab's machine that loads the game's own TypeScript through Vite, and writes plain NumPy arrays, a CSV index and a Markdown data sheet | The same code that recorded a flight reads it, rebuilds its world and flies it again, so the export cannot drift from the game. `.npy` and CSV need no library on either side and every training stack reads them | A Python exporter (would re-implement the format and could not re-fly); Parquet or HDF5 (a dependency for little gain at this size); a download button in the game (the secret key would be in a browser) |
| D-41 | The action exported is the stick, with the assist named in the index, not the motor commands | "Flying from state" as a person does it is a mapping to sticks; what the sticks mean differs by assist, so mixing assists unlabelled would teach nonsense. Motor commands are in the table as state for anyone who wants the inner loop | Exporting motors as the action (that is the flight controller's behaviour, not the pilot's) |
| D-42 | The strike exclusion is in the export code, keyed on the stage type in the operation's definition, and an operation the build does not know is left out whole | A rule that lives in a document gets forgotten; a rule in the only path from the database to a training file does not. Unknown operations cannot be classified, so the safe reading is to export none of them | Filtering afterwards by hand; exporting everything with a flag column |
| D-43 | A part sets physical inputs and `buildQuad` derives the flight model; the figures on screen are computed from that model by the bench | The trade-offs are then true by construction (a bigger pack flies longer and climbs worse because it is heavier, not because a table says so), and they are the ones real builders face | A table of stat changes per part: any number can be typed, balance is by hand, and it teaches nothing |
| D-44 | The propulsion model's free constants are fitted so the stock loadouts give the reference aircraft back; the other airframes use the five-inch fit | Every lesson is calibrated on the reference aircraft; a workshop that made the stock drone fly differently would undo that | An independent absolute model: it would land near the reference, not on it |
| D-45 | Thrust to weight is shown with the pack's sag in it (6.7 to 1 for the stock five-inch, not the 9.3 of its nominal figures) | It is what the simulation gives a pilot who holds full throttle, and it is why a pack's resistance is worth reading | The paper figure: bigger, familiar from shop pages, and not what is flown |
| D-46 | Unlocks are by airframe level, earned by flying that airframe; there is no cap on how many slots may be changed | The owner asked for the feel of a shooter's loadout bench: a thing that levels with use. A cap on attachments is that genre's limit; here the limit is weight, drag and current, which is the real one | The points tree of the plan; an attachment cap |
| D-47 | A recording stores the numbers its build came to, and the database row names the build in the existing `quad` column | A recording must re-fly exactly after the catalogue changes; and a new column would need the owner to run SQL, with every upload refused until they had | Storing parts only and rebuilding; a new column |
| D-48 | The reference whoop is left exactly as it was; the workshop's whoop has its own motor efficiency and cell | Flights already recorded on the reference whoop must re-fly as they were. Found on the way: with honest efficiency on the old, weak cell the whoop could not leave the ground on the Easy assist | Correcting the reference |
| D-49 | The controller's design bandwidth comes down when the motors are slower than a loop can usefully outrun | Found by flying the seven-inch: with five-inch gains its derivative term was all noise and it climbed away by itself. Both reference aircraft are inside the limit and untouched | Per-airframe hand tuning |
| D-50 | Where there is no physics to model, a functional part is a stated rule of the game: marking range, the cargo hook, picture range and lateness, reach against jammers | They give the parts a use in the operations without pretending to model optics or radio, and they stay inside the content limits | Leaving those slots as weight only |
| D-51 | The bench computes its figures in closed form and by short one-dimensional integrations, not by flying the simulation each time | A card's gains and costs have to appear as the pointer crosses it; tests tie the bench to the simulation | Flying a test card per preview |
| D-52 | The fair board is "the stock five-inch only", a second database view, not a filter on the first | The first view keeps each pilot's one best flight; filtering it would drop a pilot whose best was on a build even though they have stock flights. And "stock" has to mean one aircraft: a stock racer is not a stock five-inch | A client-side filter; "any stock airframe" |
| D-53 | The game asks for the aircraft column and the stock view and falls back when the database has neither | The owner brings the database up to date when they choose; until then nothing breaks and nothing is passed off as something it is not | Shipping the change dark until the script is run; a flag in the game |
| D-54 | Pinning a study pilot is a link that sets a value in their browser, marked in every recording | The lab recruits and briefs its pilots elsewhere; a link is what it can hand out. It is not a lock, and says so: the recording's own header is the evidence of what was flown | Accounts with roles; a server-side rule (there is no server) |
| D-55 | A GPS return is flown through the pilot's own sticks, by the game, on the Easy assist only | The simulation is given sticks and records sticks, so a return flown that way re-flies exactly and needs no second controller. It can only be done where the sticks ask for a tilt and a climb, which is the Easy assist; in rate modes the drone is lost as before | A second flight mode inside the controller (changes the controller mid-recording); teleporting the drone home |
| D-56 | The stretch a drone flies itself is marked in the recording and left out of the exported tables | The dataset is of people flying. Rows whose action is an autopilot's would be learnt as a person's | Exporting them with a flag (every user of the data would have to remember to filter) |
| D-57 | A returning drone keeps low (8 m) and rises only over what is in its way | The first version climbed to 30 m to clear everything on the map, and in the browser a sentry shot it as it rose. A return that lifts the drone into plain sight is no use in the operations that have jammers | A fixed safe height; making a returning drone invisible to sentries (it would be a free pass through a guarded area) |
| D-58 | The avionics slot holds one of barometer, GPS, or flow sensor with rangefinder | It makes the slot a choice between flying far in the open (GPS: hold anywhere, return when jammed) and flying close and indoors (flow: hold near a surface, follow roofs and floors). Real modules of each kind exist | Letting a build carry both: then it is not a choice |
| D-59 | A load is extra mass at the centre of mass, set by the game between ticks and recorded as an event; the flight controller is not told | Weight then acts on everything it should (climb, stopping, landing, the battery) without a second aircraft definition, and a real flight controller is not told either: its height hold finds out through its integrator. Recorded as an event, a loaded flight re-flies exactly | Rebuilding the aircraft's parameters at each drop (changes the aircraft mid-recording); telling the controller the load |
| D-60 | The Easy assist no longer falls back to "landed" while a climb is being asked for on the pad | With the stick held up it was flipping between landed and taking off on alternate ticks, so the motors got about half of what a take-off asks: an empty aircraft scraped off the ground and a loaded one sat there. The same fault was behind the whoop's reluctance to leave the ground noted in D-48 | Raising the take-off thrust to make up for it |
| D-61 | The gate asks "does this name exist?" through a database function that answers yes or no for one name | The game's key may add a pilot but not read the table, so the only other way to find out is to try to add the name, which creates it: a returning pilot's typing mistake would become a new account. The function lists nothing. Until the owner adds it the game falls back to trying to add, and says what happened | Letting the game read the pilots table; no check at all for returning pilots |
| D-62 | The name is required, but a database that cannot be reached does not lock the game: the gate offers flying unrecorded | The owner wants every pilot named. A hard lock would make the game unplayable whenever the database, or the visitor's connection to it, is down, and nothing would be learnt by that | A hard lock; letting people in under an unchecked name (two pilots could then share one without knowing) |
| D-63 | Automated checks pass the gate with a stored flag and fly unrecorded | They must not send flights to the lab's database, and they must still be able to start at the title screen | A test pilot name (their flights would be sent) |
| D-64 | Rotor speeds, thrust and accelerations are not recorded; the export recomputes them by flying the recording again | The recording already holds everything that goes into the simulation, and the simulation repeats itself exactly. Recomputing costs nothing in the browser or the database, can be done at any rate, and can be extended later (a camera picture, a sensor model) without anyone flying again | Recording them: ten times the upload for numbers that are already implied |
| D-65 | What the full-rate table leaves out is decided by the fifty-a-second table, row for row | One rule in one place for what may not be exported (strike stages) and what is not a person's action (a drone flying itself). A second copy of that rule would be a second place for it to be wrong | A second filter written for the full table |
| D-66 | The data sheet and the README say what the data is not | The owner asked whether this is real telemetry for training real drones. It is not, and anyone handed the files should read that before they read a column | Leaving it to the reader |
| D-67 | The command written for learning is collective thrust and body rates, taken from inside the flight controller | A stick means nothing outside this game. The rate asked of the inner loop and the mixer throttle exist on every flight whatever the assist, and thrust with body rates is the command learned quadrotor policies give and the one reported to carry best from simulation to a real aircraft (sources in `policy-training-plan.md`). The controller now keeps what it asked for each tick (`request`, `throttleRequest`); nothing about how it flies changed, and old recordings fly again as before |
| D-68 | "Thrust" in the tables is the thrust a throttle settles at in still air at the nominal voltage, over the mass as flown | The motors answer to a command, not to a force, as on a real aircraft. Writing the thrust actually made would make the command depend on the battery and the airspeed, which a policy does not choose. The map both ways is in the aircraft file, and the throttle itself is in the table |
| D-69 | Robotics axes in the learning tables (world east-north-up, body forward-left-up, quaternion scalar first) | So nobody has to convert. Both changes are plain rotations, which a test holds, so nothing is mirrored and turn rates go across as vectors. The game's own tables keep the game's axes |
| D-70 | MuJoCo is the rigid body and the contact; the propellers are the game's force model, ported and applied each tick | It is how a quadrotor is put into a general physics engine, and it is what lets the two agree to floating point: same forces, same integrator (semi-implicit Euler, 1 kHz). MuJoCo was the owner's choice of simulator ("mujoco or something lightweight"). The port is checked against flights from the game, not against itself |
| D-71 | The parity check also flies a model with the aerodynamics taken out | Agreement by itself says the port is right. What a lab wants to know as well is what the extra effects are worth, because a simulator built from mass, inertia and a thrust constant is what most people have. Answer: centimetres in a second near a hover, metres in two seconds at speed |
| D-72 | The inner loop is ported too, and the environment's action goes through it | A policy that commands rates needs the loop that turns rates into motors, and it should be the loop the pilots flew through. Its gains travel in the aircraft file rather than being worked out again in Python, so the two cannot drift apart |
| D-73 | Recorded commands are not played back on another aircraft; recorded paths are followed | Measured: on the recorded aircraft the commands hold the path to centimetres for a second; five per cent more mass and they are 19 cm out. A path, though, can be flown by any aircraft able to, and following it yields commands that are right for that aircraft. The output says plainly that these are a controller's commands along a pilot's path |
| D-74 | One function makes the observation, for the environment and for the packed flights alike | A policy fitted to the flights must see in the environment what it saw in the data, or the first thing it meets is a shift nobody intended |
| D-75 | A state sample at the tick a fresh drone is put down is not compared, and no recomputed row is written for it | The stored sample at that tick is the fresh drone on its pad; the re-fly, asked at the same tick, still holds the one being replaced. The comparison then reported the distance between the wreck and the pad. Found when a scripted flight for the demo came out "diverged" by 171 m |
| D-76 | The radio is voices only: four call signs, words on screen, a click | The owner asked for characters "like a real game". Voices need no change to the rule that nobody is modelled, and they are most of what a cast adds: someone to brief, to warn, to praise. Figures on the ground are a separate decision, left with the owner (`missions-plan.md` 3.8). Recorded voices likewise |
| D-77 | What sets a line off is something the mission logic already knows | So the radio cannot change the rules or tell the pilot anything the game does not know. The sentry calls come from the radio watching the same exposure the bar shows, which also lets it call every sighting where the mission's own event fires only once |
| D-78 | Wordings are picked by a seed (the operation and the attempt), not by chance | The same flight hears the same lines, so a recording's notes of what was said can be trusted, and a test can say what will be heard. Another attempt hears other wordings |
| D-79 | A line waits its turn; only one that matters more cuts in; what has gone stale is dropped, except what is still true | Found in the browser: "fresh drone on the pad" was being dropped behind "it is tracking you" and "shot down". It is still true ten seconds later, so it now waits |
| D-80 | The mission's own "a lookout has seen you" message is left off when there is a radio | Kestrel says it. The first browser run showed both at once |
| D-81 | The plan's figures use the mission's own line of sight and the rate at which a post's bar fills | A plan screen that disagreed with the flight would be worse than none. Held by a test that moves a stand-in along a route through the mission logic itself |
| D-82 | A route is costed at a cruise of under half the build's top speed, on three quarters of its hover time | An estimate, and labelled as one ("the figures are for a drone that keeps to it"). The point is to compare routes and builds, not to predict a flight |
| D-83 | The plan is always there: a suggested route through what the operation asks for | So planning is a choice. A pilot who presses Launch on the briefing flies as before, with a route on the small map |
| D-84 | Another pad moves the operation's `launch`, and everything follows from that | Home, the fresh drone and the GPS return all read the one field, so nothing else needed to know. The recording keeps the plan, because the task's name no longer says where the flight began; the export reads the pad from it |
| D-85 | The timed run, the convoy and the guided first flight offer one pad | Their times and their fairness depend on where they start |
| D-86 | Scenes are made from the operation and from the recording, not authored | No video, nothing to download, and every operation gets them without anyone drawing them. The launch scene flies the route the pilot drew; the ending scene plays the pilot's own flight |
| D-87 | The simulation does not run during a scene; the drone is drawn where it stands or where the recording says it was | A scene cannot then change a flight or its recording. The one scene that is in flight, the lost drone from outside, is a camera on the live simulation and nothing else |
| D-88 | No full cut in flight | Taking the picture from someone flying in first person is a crash. The outside view is used only once the drone is lost and the pilot has nothing to fly |
| D-89 | A scene shot has its own plain lens, and a camera that follows the drone zooms on it | The flight lens is very wide: from three metres the drone was a speck on its pad, and in a replay it was a dot until it reached the camera. First seen in screenshots. The lens model will not go below forty degrees across, so the long lens bypasses it; nothing is remapped at that angle anyway |
| D-90 | Enter and the arm switch skip a scene, and that press does not also start the motors | They are what a pilot's hand is already on. Found in the browser: Enter was being taken as the arm key before the scene saw it |
| D-91 | The browser tools run with scenes off, bar the one that tests them | A software renderer plays a thirteen-second scene in a minute or two. The tools test what they tested before; `scene-test.cjs` follows the scene shot by shot instead of by the clock |

## Open questions

None open. The three that stood here became D-12 (acro first), D-13 (link
delay) and D-14 (gamepad throttle).

## Known limits of the model

- Every airframe number is an estimate (see "Where the numbers come from").
- The quad is perfectly tuned and its sensors are perfect.
- Prop wash is a plausible disturbance in the right flight regime, not a
  fluid simulation; its strength is tuned by feel and has not been compared
  with flight logs.
- Wind is a steady flow plus gust noise. There is no turbulence behind trees
  or buildings.
- Collisions end the flight or bounce; props do not bend and arms do not break.
