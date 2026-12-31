# Tasks

Status: `[x]` done and verified · `[~]` in progress · `[ ]` not started · `[-]` dropped

Last updated: 2026-12-07

## Milestone 0 — Research and specification

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-1 | Deep research: skill transfer, existing sims, flight dynamics, tech stack, curriculum | all | Five note files in `research_notes/`, plus two verification passes (see log for what they could and could not check) |
| [x] | T-2 | Synthesize research into one cited report | all | `reports/FPV drone training simulator design.md` |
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
| [x] | T-13 | Physics test suite | R-28 | `npm test` green |

## Milestone 2 — Fly it

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-14 | Fixed-step game loop with render interpolation | R-1 | Frame-rate independence test passes; the browser loop interpolates between ticks from a pose history (`main.ts`). The interpolation itself has no test of its own |
| [x] | T-15 | Gamepad / RC input, mapping wizard, calibration, persistence | R-8, R-9, R-12 | Wizard completes with a simulated radio in a browser run (`tools/radio-test.cjs`) and in unit tests. **No real radio or gamepad has been tried** |
| [~] | T-16 | Keyboard virtual sticks | R-10 | Take-off, height hold and descent from the keyboard checked in a browser run (`tools/keyboard-test.cjs`). The scripted keyboard pilot did not manage a clean touchdown, so "land" is not ticked |
| [x] | T-17 | Arming logic and reset | R-11 | Arm refusal test; refusal and switch-cycling seen in the browser run |
| [x] | T-18 | Scene: sky, sun, terrain, shadows, fog | R-20 | Screenshot review |
| [x] | T-19 | Vegetation, structures, gates, pads | R-20 | Screenshot review (trees and grass rebuilt, see D-15) |
| [x] | T-20 | Quad model, FPV / chase / line-of-sight cameras | R-21, R-25 | View cycle screenshotted in all three modes |
| [x] | T-21 | Post chain and FPV lens | R-21 | Lens curve and link noise seen in screenshots |
| [x] | T-22 | OSD | R-22 | All fields seen live in screenshots |
| [~] | T-23 | Motor audio | R-23 | Written and wired to rotor speed. **Not listened to**: there is no audio output here |

## Milestone 3 — Train with it

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-24 | Flight recorder and metric functions | R-15 | Every metric tested on a synthetic flight (`tests/metrics.test.ts`) |
| [x] | T-25 | Lesson data model and curriculum content | R-13, R-14 | 22 lessons in 7 stages; data sanity tests pass |
| [x] | T-26 | Session state machine, gate sequencing, zone and landing checks | R-13, R-14 | A scripted pilot flies every lesson to completion headlessly (`tests/training.e2e.test.ts`) |
| [x] | T-27 | Debrief screen with medals and coaching tips | R-14, R-16 | Every metric maps to a tip (test); debrief seen in a browser run |
| [x] | T-28 | Progress, mastery gating, personal bests | R-13, R-18 | Survives reload (test); saved progress read back in a browser run |
| [x] | T-29 | Ghost replay | R-18 | Ghost follows the stored path within 0.2 m (test), is saved on a personal best, and was seen flying in a second attempt in a browser screenshot |
| [x] | T-30 | Real-world modifiers: wind, battery, link degradation | R-19 | Lessons for each; link noise screenshotted |
| [x] | T-31 | Menus, settings (rates, throttle limit, tilt, FOV, quality, quad) | R-12, R-17, R-24 | Screens screenshotted; values persist in local storage |
| [x] | T-32 | "Before your first real pack" checklist | principle 1 | Reachable from the menu |

## Milestone 4 — Ship

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-33 | Browser verification: headless run, screenshots, console clean | R-24, R-26 | Three browser runs finish with no console errors, on the dev server and on the production build. **Frame rate on real hardware not measured** (R-24 is unproven) |
| [x] | T-34 | README: how to run, controls, how to connect a radio | R-26 | `README.md` |
| [~] | T-35 | Production build and publish a playable link | R-26 | `npm run build` and `npm run build:single` work and the single file starts from disk. Published as a private page; the 3D view could not be checked inside that page's viewer from here |

## Milestone 5 — War setting and campaign (requested 2026-12-07)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-36 | War-zone map: roads, ruined village, road block, supply dump, wrecks, power line, craters | R-29 | Map tests pass; screenshot review |
| [x] | T-37 | Fly-through ruins with named openings | R-30 | Tunnel test passes for both archways, the warehouse and the garage |
| [x] | T-38 | Ground marks (roads, yards, burns) shared by terrain and grass; village ground levelled; roads banked above water | R-29 | Screenshot review; test that roads and buildings are dry |
| [x] | T-39 | Vehicles, poles, wires as props; smoke, fire, explosions | R-29, R-36 | Screenshot review |
| [x] | T-40 | Mission engine: route, mark, strike, deliver, return, jammers, sentries, drones, scoring | R-32 to R-35 | 51 engine tests pass |
| [x] | T-41 | Seven operations placed on the map | R-31, R-37 | Data tests pass for every operation |
| [x] | T-42 | Campaign store: best scores, unlocking, ranks | R-31, R-35 | Tests pass; progress read back in a browser run |
| [x] | T-43 | Game integration: mission start, events, respawn, results | R-31, R-34, R-36 | Browser run completes operation 1; a strike and a sentry shoot-down seen in operation 5 |
| [x] | T-44 | Menus: operations list with rank and stars, briefing with map and flight assist, after-action screen | R-31, R-35 | Screens screenshotted |
| [x] | T-45 | Campaign HUD: score, drones, time, sentry meter, link strength, typed markers | R-33, R-34 | Seen in screenshots |
| [~] | T-46 | Play-testing and balance | all | **Not done.** No operation has been flown by hand. A test shows every target can be seen or reached and every marker is clear, and operation 1 was completed in the browser by placing the quad at each task; operations 2 to 7 have not been completed end to end. Par times, star thresholds, sentry and jammer strengths are first guesses |

## Milestone 6 — Public hosting (requested 2026-12-07)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-47 | Deploy to GitHub Pages from the default branch | R-26 | Done: the owner switched Pages on (source: GitHub Actions) and GitHub reports the deployment succeeded at https://richik-p.github.io/drone-fpv-game/. The page itself has not been opened from this session, whose network does not reach github.io |

## Milestone 7 — Third-person view (requested 2026-12-07)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-48 | Third-person camera behind the drone, with an aim mark, a View setting, and a View choice on briefings and in Free flight | R-38 | Seen in the browser: flight, a turn, a wall behind the drone; briefing buttons stay on screen at 1280x720 and 1100x560 |

## Milestone 8 — Easier, clearer, more alive (requested 2026-12-07)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-49 | Easy assist: height hold on self-levelling; default; offered once to existing pilots | R-39 | 21 tests; flown with real key presses in a browser run |
| [x] | T-50 | Throttle curve for the manual assists, with a slider in Settings | R-40 | Default 45 percent around the airframe's hover point |
| [x] | T-51 | Tutorial coach, its card on the HUD, and the campaign's unlock rule for a tutorial | R-41 | 9 coach tests, 3 unlock tests; `tools/tutorial-test.cjs` passes |
| [x] | T-52 | Basic Training mission and three operations through buildings (built by a second worker to the mission contract) | R-41, R-42 | 93 data tests against the real map |
| [x] | T-53 | Sight line for marking checked up to the target's surface | R-43 | Test with a wall one metre in front of a target |
| [x] | T-54 | Title screen, Operations and Flight school screens, "How it works" page, button style (built by a second worker) | R-44, R-45 | Screens reviewed; browser checks pass through the new menus |
| [x] | T-55 | Water as a surface, trees as trunk and foliage, crash events, effects and impact sounds, water shader (built by a second worker) | R-46 to R-49 | 15 tests; pictures reviewed |
| [x] | T-56 | Landing help in Easy; water as the floor for height hold; roofs and floors count as landed | R-39 | Tests for landings at up to 15 m/s over the ground, the lake, a roof |
| [x] | T-57 | A pass on how trees are drawn | R-20 | Done 2026-12-10: fuller broadleaf crowns with a dark heart and sturdier limbs; denser, less regular conifers with ragged boughs. Looked at in close and distant screenshots, against and with the sun. Frame rate with many trees in view unchanged in the software renderer (37, 25, 19 against 35, 24, 18); not measured on real graphics hardware |
| [~] | T-58 | Play-testing of the tutorial, the Easy assist and the three new operations by hand | all | **Not done.** Rates, landing help, star thresholds and sentry ranges are first guesses |

## Milestone 9 — Flight recording, accounts and telemetry (requested 2026-12-07)

Plan and the owner's decisions: `telemetry-plan.md`.

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-59 | Phase 0: recorder for every flight, run file format, exact re-fly, replay screen, save to a file | R-50 to R-53 | 14 tests; `tools/replay-test.cjs` passes |
| [x] | T-60 | Phase 1: username, upload to the lab's database, public leaderboard | R-54 to R-58 | 25 tests; browser run against a stand-in; then against the real database after the owner ran `supabase/schema.sql` (`LIVE=1 node tools/upload-test.cjs` passes) |
| [x] | T-61 | Phase 3: export for training (flying only, no strike stages), re-fly check, data sheet | R-59 to R-62 | 24 tests; `npm run export:selftest` passes, NumPy loads the tables. Run by the owner against the real database on its three test flights: two tables, one exact re-fly, one bad file listed and skipped |

## Milestone 10 — The workshop: parts, levels, performance stats (requested 2026-12-07)

Plan, sources and what was built: `workshop-plan.md`.

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-62 | Catalogue, `buildQuad`, the bench and its comparison | R-63 to R-67 | 21 tests in `tests/parts.test.ts`, including builds flown in the simulation |
| [x] | T-63 | Levels, unlocks, saved builds, blueprints | R-68, R-69 | Tests in `tests/workshop.test.ts` |
| [x] | T-64 | Builds flown in operations and free flight; functional parts; recording, re-fly and export | R-71, R-72 | Tests; `tools/replay-test.cjs` still passes |
| [x] | T-65 | The workshop screen, the drone drawn from its parts, the bench view, sounds | R-70, R-74 | `tools/workshop-test.cjs` passes (29 checks, from the title screen to an exact re-fly of a flight on a build); `tools/workshop-shot.cjs` holds its layout at 1024, 1280 and 1920 wide; screenshots looked at. The sounds have not been heard |
| [x] | T-66 | A study link that pins a pilot to the stock five-inch | R-76 | Browser run. The mode in which the game assigns builds to pilots (plan section 9) is not built |
| [x] | T-67 | The aircraft on the leaderboard, and a stock five-inch board | R-75 | Tests in a real Postgres and against a stand-in server. **Waiting on the owner** to run `supabase/leaderboard-builds.sql` on the live database |
| [x] | T-68 | GPS return when the picture is lost to a jammer | R-77 | Tests; `tools/rescue-test.cjs` |
| [x] | T-70 | Flow sensor and rangefinder; supplies that have weight | R-78, R-79, R-80 | Tests; `tools/supplies-test.cjs` |
| [ ] | T-69 | Balance from what pilots build and fly | plan phase 5 | Needs pilots |

## Milestone 11 — A pilot name before anything else (requested 2026-12-11)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-71 | The gate: new pilot or returning pilot, with the refusals each needs; the database function behind it; the tools taken past it unrecorded | R-81 | 12 new tests; `tools/upload-test.cjs` passes against a stand-in. **Waiting on the owner** to run `supabase/pilot-exists.sql` on the live database |

## Milestone 12 — What the data holds (asked 2026-12-11)

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-72 | Full-rate export by re-flying: rotor speeds, thrust, specific force, angles, current; the data sheet's "what this is, and is not" | R-82 | 4 new tests; `npm run export:selftest` passes with `--full`, NumPy loads the tables |
| [ ] | T-73 | Fit the simulated aircraft to a real one from measured flights; a sensor model; camera pictures rendered from recordings | what would make the data matter for a real aircraft | Not started: needs the owner to choose the aircraft and its command interface |

## Milestone 13 — The flights as training data for policies (asked 2026-12-12; first part built the same day)

Plan and sources: `policy-training-plan.md`, which now begins with what was built. The owner chose the simulator: "use mujoco or something lightweight".

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-74 | An export made for learning: robotics axes, commands as thrust and body rates, the aircraft as a file, each task's geometry, stretches of unbroken flight | R-83 | 15 tests in `tests/learn.test.ts`; `npm run export:selftest` makes it through the real export. **Not done:** a per-row goal for lessons; a registered Minari dataset (the pack is flat arrays in the D4RL layout) |
| [x] | T-75 | The flight model from Python | R-84, R-85 | Done another way than planned: not a bridge to the game's code, but the game's aircraft in MuJoCo, with a Gymnasium environment on it |
| [x] | T-76 | The aircraft in MuJoCo, and a parity check that puts a number on the gap | R-84 | `python -m sticktime.parity` passes: 17 flights, four aircraft, 0.00000002 m. The plain model's gap is in `python/README.md` |
| [~] | T-77 | Relabelling human paths under varied dynamics; training runs that show whether the flights help | R-85 | The relabelling is built (`python -m sticktime.track`). **No training run has been made**, and no pilots' flights have been through any of it: the figures are on flights flown by a script |
| [ ] | T-78 | A trained policy flown in the browser as a ghost to race | plan step 5 | |
| [x] | T-86 | The re-fly check and a fresh drone put down on a sample tick | R-86 | A test that fails without the fix |

T-73 (a real aircraft) is step 6 of the same plan.

## Milestone 14 — Operations that play like a full game (asked 2026-12-12; first three steps built the same day)

Plan: `missions-plan.md`, which now begins with what was built.

| | ID | Task | Serves | Done when |
| --- | --- | --- | --- | --- |
| [x] | T-79 | Radio and a cast of four; briefings spoken over the map | R-87 to R-89 | 20 tests; `tools/voices-test.cjs` passes. Not built: title cards outside the launch scene; a setting for "important only" (the guided first flight uses it, the pilot cannot choose it) |
| [x] | T-80 | The plan screen: pad, route with its cost, height, the call home; a small map in flight; plan against flown in the debrief; the plan in the recording | R-90 to R-94 | 13 tests; `tools/plan-test.cjs` passes. Not built: threats shown as uncertain until scouted; choosing the order of things to mark |
| [x] | T-81 | The director: launch scene from the route, ending scene from the recording, the lost drone seen from outside | R-95 to R-97 | 10 tests; `tools/scene-test.cjs` passes; screenshots looked at. The lost drone is watched live, not replayed. No hand-made scenes |
| [ ] | T-82 | Scripts: things that change mid-flight, on the eleven operations there are | plan 3.5 | |
| [ ] | T-83 | Things that move (patrol vehicle, supply truck, a second pilot's drone, birds), four new kinds of stage, three new operations | plan 3.4, 3.6 | |
| [ ] | T-84 | Interceptor, moving delivery, hold, perch; three more operations; acts and a campaign map | plan 3.4, 3.6, 3.7 | Acts exist as a label on each operation and on the title card; there is no campaign map |
| [ ] | T-85 | People on the ground; recorded voices | plan 3.8, 3.9 | **Needs the owner's decision**: the first changes a content limit |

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
- 2026-12-06 — Research status. (Corrected: an earlier version of this entry said all five note files came from search-result summaries. Three did: transfer, existing simulators, curriculum. The flight-dynamics note read firmware and simulator source directly from GitHub at pinned tags, and the tech-stack note read its GitHub-hosted sources directly.) A papers verification pass could read nothing. A second pass did read 43 pages on betaflight.com, oscarliang.com, manual.edgetx.org, store.steampowered.com and discourse.threejs.org and confirmed or corrected the practitioner and firmware claims; it reached them with `curl` through the session proxy rather than the page-fetch tool it was told to use. Academic-paper figures remain unverified.
- 2026-12-06 — Research report written (`reports/`). It states what was verified against full pages and what was not; no academic paper could be opened.
- 2026-12-06 — Game made playable: renderer, input, audio, training logic, menus, HUD and the main loop. A background builder wrote the training module; it was stopped before writing unit tests, which were then added by hand.
- 2026-12-06 — Graphics pass (D-15): foliage-card trees, grass blades that share the terrain's ground-cover shader, a rebuilt mountain ring, noise-based water ripples, stronger sun against sky light, less haze. Render resolution is now budgeted per quality level and quality steps down by itself at low frame rates (D-16).
- 2026-12-06 — Browser checks added in `tools/`. Driving the controller wizard with a simulated radio found a real fault: a stick sweep that missed one corner left that side calibrated short. Fixed (D-17) and covered by a test.
- 2026-12-06 — Requirements re-read against the build. Added the throttle limit that R-12 asked for; widened camera tilt to 0–60 degrees and field of view to 90–170 degrees as R-21 says; wrote the per-metric tests R-15 asks for. Still open against the requirements: R-24 (frame rate on real hardware), R-23 (audio not heard).
- 2026-12-06 — 142 tests pass. Production build is 790 kB of script (218 kB compressed).
- 2026-12-07 — Owner asked for a war game through open landscape, forests, broken buildings, cars and trucks, and for it to be more like a game. Requirements extended (R-29 to R-37 and a "Content limits" section); decisions D-19 to D-24 record how and where the line was drawn.
- 2026-12-07 — War-zone map and mission engine built. The mission engine and its tests were written by a second worker to a written contract (`game/missionTypes.ts`) while the map was built; its departures from the brief are listed in its tests and were accepted (finer line-of-sight sampling, lost drones disarmed by the engine).
- 2026-12-07 — First screenshots showed part of the village under water, because the terrain dips there. Fixed in the terrain function (level ground under the village, roads banked above the water line) and covered by a test.
- 2026-12-07 — Campaign wired into the game and checked in the browser. 244 tests pass. Not play-tested by hand (T-46).

- 2026-12-07 — `main` created at the owner's request and holds the whole game. A GitHub Pages deploy workflow was added. Action versions were taken from the tags that exist today (checkout v7, setup-node v7, configure-pages v6, upload-pages-artifact v5, deploy-pages v5), not from memory.
- 2026-12-07 — Third-person view added at the owner's request (R-38, D-25). Adding the View choice to the briefing pushed the Launch button off a 720-pixel-high window; the buttons of every card are now pinned to the bottom of the card. First run of the Pages workflow on GitHub: install, 245 tests and the build passed; the deploy step failed because Pages is not switched on yet (T-47).
- 2026-12-07 — Owner opened the Pages address and got "page not found": Pages was still off. The workflow now tests every push and deploys from whichever branch is the default, so the one setting is all that is needed whether or not the default branch is changed first.
- 2026-12-07 — Pages switched on by the owner; first deployment succeeded (run 47756019618, from the default branch). Not opened from this session: github.io is outside its network.

- 2026-12-07 — Owner played the hosted game: could not hover (keyboard), asked for a tutorial, missions with progression and through buildings, an info page, a leaner title screen, sound effects, and more realistic crashes, water and trees. Requirements R-39 to R-49; decisions D-26 to D-34.
- 2026-12-07 — Work split four ways: the Easy assist, the tutorial coach and all merging in the main checkout; missions, menus, and crash/water/trees each by a second worker in its own git worktree, to written file ownership. Merges: missions clean; menus two small conflicts in the briefing header; crash work clean. One test broke at each merge and was a real question each time (does the operation after a tutorial start open; do assists pay a bonus or a penalty; does the water give a ground cushion).
- 2026-12-07 — Shipped in four deploys so the owner could fly sooner: Easy assist; tutorial and missions; menus; crashes, water and trees. 334 tests pass.
- 2026-12-07 — Reported by the workers and not fixed: the tree-drawing pass was not started (T-57); tree shake and sparks were not seen in a still picture; the new sounds have not been heard by anyone; the water's extra cost is the same on every quality level; `keyboard-test.cjs` and `radio-test.cjs` were changed for the new settings and not re-run.
- 2026-12-07 — Owner asked for name-only accounts and stored telemetry as data for drone-training research, and asked for a plan first. Plan written; owner answered (flying from state and how people learn; ethics and consent handled by their lab; public leaderboard; username only). Phase 0 built the same day: recording, exact re-fly, replay, save to file. Measured file size is about three times the plan's estimate (see the plan, 9a).
- 2026-12-07 — Owner created the Supabase project and sent its address and public key. Phase 1 built: database script with tested access rules, pilot name screen, upload queue, leaderboard. Not yet run against the real database: its tables do not exist until the owner runs the script.
- 2026-12-07 — Owner ran the database script. Every request the game makes was tried against the real project by hand and then from a browser: accepted where it should be, without effect where it must not be. Phase 1 is live. Test pilots `zz-test-...` are in the database for the owner to delete.
- 2026-12-07 — Export built (phase 3). Tested against a stand-in database only, by design: the secret key stays with the owner.
- 2026-12-07 — Owner ran the export on their machine. First run found nothing and blamed the key, wrongly: the only flights were test pilots', which are left out by default. The export now says which kind of "nothing" it is. Second run, with `--include-test`, exported the test flights from the real database.
- 2026-12-07 — Owner asked how to improve the game and for one direction of in-game research: parts for the drone, modelled on real ones, with planned performance stats. Plan written (`workshop-plan.md`) from eight pages of a practitioner's guides and the Betaflight release notes, with a hand check of a motor-and-propeller model against the stock quad.
- 2026-12-07 — Owner: "implement the plan and make it fun", in the manner of a shooter's loadout bench. Taken from that genre: a thing that levels with use, slots round a model, parts with pros and cons, stat bars, saved loadouts. Not taken: its look, its name, or a cap on attachments (the cap here is weight, drag and current).
- 2026-12-07 — Catalogue, `buildQuad` and the bench built and tuned against their own printout. Three results of the first printout were wrong and were fixed in the physics, not in the numbers: high-pitch props gave no extra speed (the pack's sag was taken from a standing punch, where the props are loaded hardest; it is now solved at speed); the seven-inch and the low-pitch props were too efficient (torque per thrust fell too fast with pitch); the whoop hovered for fourteen minutes (its motor was given the five-inch's efficiency).
- 2026-12-07 — Flying the builds found two things the bench could not: the seven-inch climbed away on its own with five-inch controller gains (D-49), and a whoop with an honest motor on the reference whoop's weak cell could not leave the ground on the Easy assist (D-48).
- 2026-12-08 — The screen and the model were given to two workers in their own worktrees, to written contracts. Both were cut off by a usage limit before they reported. Their files were checked for anything outside their remit (none), merged, and finished in the main checkout: the sounds were written, the bench camera eased back, the other callouts made to step aside while a slot is open, and the worker's own screenshot tool fixed where it had stopped.
- 2026-12-08 — Found by the browser run: on a 720-pixel-high window the briefing's aircraft line was below the fold; it now sits beside the Launch button. And an operation called off at once paid for an attempt; an unfinished attempt now earns only for the flying done. 435 tests pass.
- 2026-12-08 — Owner: "continue". Built the two items left open for the lab: the aircraft on the leaderboard with a stock five-inch board (D-52, D-53), and a study link that pins a pilot to the stock five-inch (D-54). Every airframe test-flown in a browser (`tools/airframes-test.cjs`); the first attempt was spoiled by editing source while it ran (the dev server reloaded the page), so browser runs now go against a built copy.
- 2026-12-08 — GPS return built (D-55, D-56). The drone's own sticks turned it the right way on the first flight in the simulation. The browser run then showed what the simulation could not: climbing to a safe height put it in a sentry's sight and it was shot down. Rewritten to keep low and rise over obstacles (D-57). In Needle (a jammer, no sentry) it flies itself 63 m out and hands back; in Blackout it still gets out of the jammer and the sentry that watches that jammer still shoots it. That is left as it is and said on the part's card.
- 2026-12-10 — Owner: "continue, what next". The tree-drawing pass, owed since the request for more realistic trees, was done first (T-57). Close screenshots showed what was wrong: conifers were a few wide branches in tidy rings and read as a stack of plates; broadleaf crowns were thin enough to see through. Fixed in the shapes and in the branch texture, at no measurable cost.
- 2026-12-10 — Owner ran `supabase/leaderboard-builds.sql`. Checked against the live database with the game's public key: both boards answer with the aircraft column, and stored flights are still unreadable.
- 2026-12-10 — Flow sensor and rangefinder built (D-58). Supplies given weight (D-59), which was first written off as changing the aircraft mid-recording; done instead as a load the game sets between ticks and the recording holds as an event.
- 2026-12-10 — The browser run of a loaded delivery found a fault older than the load: on the Easy assist the take-off got half its thrust (D-60), so anything heavier than an empty aircraft stayed on the pad. Fixed in the take-off logic. Every Easy flight now leaves the ground more promptly than before; flights recorded on the Easy assist before this will no longer re-fly exactly from the pad.
- 2026-12-11 — Owner played it ("feels good as a prototype") and asked whether the data is really of use for training a real drone. Answered plainly: it is simulator data on an estimated aircraft, with the stick as the action; good for studying how people learn and for baselines inside the simulator, not real telemetry. What can be regenerated by re-flying (rotor speeds, thrust, accelerations) is being added to the export.
- 2026-12-11 — Owner asked for a pilot name to be required at the start, with new and returning pilots told apart. Built as a gate (D-61 to D-63). The live database was asked the new question and answered "no such function", as expected before the script is run: the fallback is what production uses until then. The upload browser test had not been run since test flights were sent back to their own screen, and failed on that; fixed in the test.
- 2026-12-11 — Full-rate export built (D-64 to D-66). Nothing new is recorded: the tables are recomputed from recordings already stored, so flights flown before today get them too, provided they still fly again as recorded.
- 2026-12-12 — Remaining browser checks run against a built copy after the gate went in: lesson, keyboard, radio and campaign all pass. The gate was also run in a browser against the live database (unknown name refused, taken name refused, a returning name in other capitals let in, nothing sent).
- 2026-12-12 — The operations HUD says what load is still on board, and says for as long as it lasts that the drone is flying itself home on GPS.
- 2026-12-12 — Owner asked two things, both "plan only". Whether the flights can be tied to a physics simulator so they matter for policy training: yes, in steps, written in `policy-training-plan.md` (milestone 13). And operations with a plan, cut scenes and characters: `missions-plan.md` (milestone 14). The second proposes one change to a content limit (people on the pilot's own side, never targets) and leaves it to the owner.
- 2026-12-12 — Owner: "do the physics sim for data first, use mujoco or something lightweight". Built: the export's `--learn` folder (R-83), a Python package that builds the aircraft in MuJoCo from a file the export writes (D-70), and a parity check against flights from the game's own simulator. First run of the check: 2e-14 m on the first flight; over all seventeen, 1e-8 m. The random buffeting in a wake agrees too, because the generator was ported bit for bit.
- 2026-12-12 — A plain model (thrust = k w² behind a motor lag) was first compared with the battery left out as well, and was 9 cm off in half a second. That was the voltage, not the aerodynamics: a fresh pack is above the nominal voltage. The plain model now keeps the battery, so the figure it gives is the worth of the aerodynamics alone.
- 2026-12-12 — My replay tool first reported 8 mm of drift in half a second on the unchanged aircraft at every-tick tables, which could not be right. The inner loop's memory was being wiped at the start of each window (the aircraft's reset also reset the loop I was carrying along the recording). Fixed: under 0.1 mm at two seconds.
- 2026-12-12 — Making the demo data found a fault in the re-fly check that is older than today (R-86, D-75): a fresh drone put down on a sample tick made a flight look "diverged". About one fresh drone in twenty. Such flights kept their fifty-a-second table but lost the full-rate one. Fixed, with a test.
- 2026-12-12 — Not done, and said so in `python/README.md`: no policy trained, no pilots' flights through the tools (the export needs the owner's key), no real aircraft, no sensor model.
- 2026-12-12 — Owner: "then the missions with a plan, cut scenes and characters". Built in that order as three commits: the radio and its cast (T-79), the plan screen (T-80), the scenes (T-81).
- 2026-12-12 — The plan's tests found that one of the alternative pads I had offered (the tree line south of the village, for Courier) is in plain view of the sentry post at the silos. Replaced by the shed. The same check on the operations' own pads found two that were already so: Blackout and Inside Job launch 144 m from the crossroads post, inside its 150 m reach, with nothing between. Left as they were (R-92 exempts an operation's own pad); the plan screen now shows it in red from the first metre, and both operations offer another pad. **Worth the owner's eye**: it may be why those two are hard from the first second.
- 2026-12-12 — Things only a browser showed, each fixed: the sentry warning said twice (by Kestrel and by the mission's own message); the radio strip on top of the stick boxes; "fresh drone on the pad" dropped behind two other lines; Enter taken as the arm key before a scene could be skipped; the drone a speck in every scene shot through the flight lens.
- 2026-12-12 — My browser check of the scenes first failed for a reason that was the check's, not the game's: the software renderer here draws the wide aerial shots at a few frames a second, and the game's clock advances at most a tenth of a second per frame, so a thirteen-second scene takes over a minute. The check now follows the scene shot by shot. It also means nobody has seen these scenes at speed.
- 2026-12-12 — After the scenes went in, run against a built copy, one browser at a time: `scene-test` (the only one with scenes on), `tutorial-test` with scenes off and once more with them on (it flies the first flight to the end, through the ending scene, to the debrief: 3 of 3 stars both times), `replay-test`, `supplies-test`, `campaign-test`, and earlier in the day `voices-test` and `plan-test`. All pass. 533 tests, the export's self-test and the MuJoCo checks pass on the same code. Not run again today: `fly-lesson`, `keyboard-test`, `radio-test`, `workshop-test`, `airframes-test`, `rescue-test`, `upload-test`; nothing they exercise was changed except the settings line that turns scenes off for them.
- 2026-12-31 — Owner asked for the recording notice to be removed from the login screen (the gate). Removed there; it stays on the pilot screen. Recording itself is unchanged, so new visitors are now recorded without being told first (R-54, R-81 and the telemetry plan's "Notice" changed to match).
