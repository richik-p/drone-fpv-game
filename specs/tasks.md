# Tasks

Status: `[x]` done and verified · `[~]` in progress · `[ ]` not started · `[-]` dropped

Last updated: 2026-12-06

## Milestone 0 — Research and specification

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-1 | Deep research: skill transfer, existing sims, flight dynamics, tech stack, curriculum | all | Five note files in `research_notes/`, plus two verification passes (see log for what they could and could not check) |
| [ ] | T-2 | Synthesize research into one cited report | all | Report in `reports/` |
| [x] | T-3 | Write requirements, design and task specs | all | `specs/` has the three documents |
| [x] | T-4 | Reconcile specs with research findings (close the open questions in design.md) | all | Open-questions list is empty or converted to decisions (D-10 to D-14) |

## Milestone 1 — Flight core (headless)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-5 | Project scaffold: Vite, TypeScript, three.js, Vitest | R-26, R-28 | `npm install` clean |
| [x] | T-6 | Rate curves (Actual, Betaflight) | R-3 | Table test passes |
| [x] | T-7 | Airframe presets | R-2 | Presets compile; sanity tests pass |
| [x] | T-8 | Flight controller: PID, feedforward, RC smoothing, airmode, acro trainer, angle/horizon | R-4 | Step-response tests pass at four throttles; stick directions tested in world terms |
| [x] | T-9 | Battery model | R-7 | Endurance tests pass |
| [x] | T-10 | Rigid body, motors, thrust, drag | R-1, R-2 | Hover, TWR and top-speed tests pass |
| [x] | T-11 | Prop wash, ground effect, wind | R-5 | Per-effect tests pass |
| [x] | T-12 | World: terrain function, colliders, contact and crash rules | R-6 | Rest, landing and crash tests pass |
| [x] | T-13 | Physics test suite | R-28 | `npm test` green (55 tests) |

## Milestone 2 — Fly it

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [~] | T-14 | Fixed-step game loop with render interpolation | R-1 | Frame-rate independence test (stepper and tests done; browser loop and interpolation not yet) |
| [ ] | T-15 | Gamepad / RC input, mapping wizard, calibration, persistence | R-8, R-9, R-12 | Wizard completes with a synthetic gamepad in a browser test |
| [ ] | T-16 | Keyboard virtual sticks | R-10 | Can take off and land from the keyboard |
| [x] | T-17 | Arming logic and reset | R-11 | Arm refusal test |
| [~] | T-18 | Scene: sky, sun, terrain, shadows, fog | R-20 | Screenshot review (sky and lighting written, not yet run in a browser) |
| [ ] | T-19 | Vegetation, structures, gates, pads | R-20 | Screenshot review |
| [ ] | T-20 | Quad model, FPV / chase / line-of-sight cameras | R-21, R-25 | View cycle works |
| [ ] | T-21 | Post chain and FPV lens | R-21 | Distortion and noise toggles visible |
| [ ] | T-22 | OSD | R-22 | All fields live |
| [ ] | T-23 | Motor audio | R-23 | Pitch tracks RPM |

## Milestone 3 — Train with it

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [ ] | T-24 | Flight recorder and metric functions | R-15 | Metric unit tests pass |
| [ ] | T-25 | Lesson data model and curriculum content | R-13, R-14 | Lessons load; thresholds are data |
| [ ] | T-26 | Session state machine, gate sequencing, zone and landing checks | R-13, R-14 | Headless test flies a lesson to completion |
| [ ] | T-27 | Debrief screen with medals and coaching tips | R-14, R-16 | Every metric maps to a tip |
| [ ] | T-28 | Progress, mastery gating, personal bests | R-13, R-18 | Survives reload |
| [ ] | T-29 | Ghost replay | R-18 | Ghost follows stored path |
| [ ] | T-30 | Real-world modifiers: wind, battery, link degradation | R-19 | Selectable per lesson |
| [ ] | T-31 | Menus, settings (rates, tilt, FOV, quality, quad) | R-12, R-17, R-24 | Values persist |
| [ ] | T-32 | "Before your first real pack" checklist | principle 1 | Reachable from menu |

## Milestone 4 — Ship

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [ ] | T-33 | Browser verification: headless run, screenshots, console clean | R-24, R-26 | No console errors; screenshots reviewed |
| [ ] | T-34 | README: how to run, controls, how to connect a radio | R-26 | README present |
| [ ] | T-35 | Production build and publish a playable link | R-26 | Link opens and flies |

## Log

- 2026-12-06 — Specs written. Scaffold, rate curves, presets, battery model in place. Controller written, awaiting step-response tests. Research running.
- 2026-12-06 — Flight core committed (b9fe1f9; first made as e303293, then re-hashed when the repository was converted to SHA-256 to match GitHub). **Correction to that commit's message:** it said the tests "cover the acceptance checks for R-1..R-7". That was not true for R-1 (no frame-rate test existed) or R-7 (the test band had been widened to 1.5–4.5 min to pass). Both are fixed in the next entry.
- 2026-12-06 — Flight core reworked after self-review:
  - R-1 now has a real test: a fixed-step scheduler (`sim/stepper.ts`) and runs at 30 / 60 / 144 fps.
  - R-7 is tested by flight profile (hover 10.3 min, freestyle 4.9 min, race 2.5 min) instead of one loose band.
  - Stick smoothing now follows the frame rate (D-10). Before, 30 fps input drained the pack about 9 % faster than 144 fps.
  - Ground effect replaced: the first version was an invented curve while this document claimed a textbook one (D-11).
  - Stick directions are now tested in world terms (roll right moves right, and so on); no sign error was found.
  - Acro trainer added (D-12); arming and airmode thresholds now match Betaflight's documented defaults.
  - Requirements R-1, R-4, R-5, R-7 reworded to say exactly what is tested.
- 2026-12-06 — Research status. Five note files were written from search-result summaries only (page fetching was failing). A papers verification pass could read nothing. A second pass did read 43 pages on betaflight.com, oscarliang.com, manual.edgetx.org, store.steampowered.com and discourse.threejs.org and confirmed or corrected the practitioner and firmware claims; it reached them with `curl` through the session proxy rather than the page-fetch tool it was told to use. Academic-paper figures remain unverified.
