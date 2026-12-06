# Tasks

Status: `[x]` done and verified · `[~]` in progress · `[ ]` not started · `[-]` dropped

Last updated: 2026-12-06

## Milestone 0 — Research and specification

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [~] | T-1 | Deep research: skill transfer, existing sims, flight dynamics, tech stack, curriculum | all | Five note files in `research_notes/` |
| [ ] | T-2 | Synthesize research into one cited report | all | Report in `reports/` |
| [x] | T-3 | Write requirements, design and task specs | all | `specs/` has the three documents |
| [ ] | T-4 | Reconcile specs with research findings (close the open questions in design.md) | all | Open-questions list is empty or converted to decisions |

## Milestone 1 — Flight core (headless)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-5 | Project scaffold: Vite, TypeScript, three.js, Vitest | R-26, R-28 | `npm install` clean |
| [x] | T-6 | Rate curves (Actual, Betaflight) | R-3 | Table test passes |
| [x] | T-7 | Airframe presets | R-2 | Presets compile; sanity tests pass |
| [~] | T-8 | Flight controller: PID, feedforward, RC smoothing, airmode, angle/horizon | R-4 | Step-response tests pass at three throttles |
| [x] | T-9 | Battery model | R-7 | Endurance tests pass |
| [ ] | T-10 | Rigid body, motors, thrust, drag | R-1, R-2 | Hover, TWR and top-speed tests pass |
| [ ] | T-11 | Prop wash, ground effect, wind | R-5 | Per-effect tests pass |
| [ ] | T-12 | World: terrain function, colliders, contact and crash rules | R-6 | Rest, landing and crash tests pass |
| [ ] | T-13 | Physics test suite | R-28 | `npm test` green |

## Milestone 2 — Fly it

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [ ] | T-14 | Fixed-step game loop with render interpolation | R-1 | Frame-rate independence test |
| [ ] | T-15 | Gamepad / RC input, mapping wizard, calibration, persistence | R-8, R-9, R-12 | Wizard completes with a synthetic gamepad in a browser test |
| [ ] | T-16 | Keyboard virtual sticks | R-10 | Can take off and land from the keyboard |
| [ ] | T-17 | Arming logic and reset | R-11 | Arm refusal test |
| [ ] | T-18 | Scene: sky, sun, terrain, shadows, fog | R-20 | Screenshot review |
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
