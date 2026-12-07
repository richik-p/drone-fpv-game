# Requirements

## Purpose

Sticktime is an FPV drone game with a flight school inside it. It has two
sides that share one flight model:

- **Flight school:** a trainer whose job is to make people better at flying
  **real** FPV quadcopters. Here every feature is judged by whether practice
  in it transfers to a real quad.
- **Operations:** a campaign of missions flown through a fictional war-torn
  valley. Here the job is to be a good game: clear goals, threats to avoid,
  a score to beat. It was added at the owner's request ("make it like a war
  game", "more like a game") on 2026-12-07.

## Who it is for

| Persona | Starting point | What they need |
| --- | --- | --- |
| Newcomer | Never flown, may not own a radio yet | A path from zero to a controlled hover and circuit in acro mode |
| Sim graduate | Can fly in a sim, about to fly a real quad | Drills that expose bad habits; battery, link and wind exposure |
| Returning pilot | Flies real quads | Their own rates and camera tilt, focused drills, honest metrics |
| Instructor | Trains others | A curriculum with objective pass standards they can point students at |

## Product principles

1. **Transfer over spectacle.** Where realism and fun conflict, realism wins in
   training modes. The campaign may bend it (lives, score, markers), but it
   never changes how the quad flies.
2. **The pilot's real setup.** Rates, expo, camera tilt, FOV and radio mapping
   use the same numbers as Betaflight and EdgeTX.
3. **Measure, then coach.** Every drill produces objective numbers and one or
   two concrete things to change, shown after the run rather than during it.
4. **Zero friction.** Opens from a URL, no install, no account.

## Functional requirements

Each requirement lists its acceptance check. IDs are stable.

### Flight model

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-1 | Rigid-body quadrotor simulated at a fixed 1 kHz step, independent of frame rate | With held sticks and pinned smoothing the trajectory is bit-identical at 30, 60 and 144 fps. With moving sticks sampled once per frame, runs differ only by input delay; at 60 fps and above no tick moves a motor by 1 % of its range and battery drain is within 2 % of ideal continuous input. 30 fps is a bounded, documented degradation (`tests/loop.test.ts`) |
| R-2 | Per-motor thrust with first-order motor lag, thrust falling with inflow, reaction torque | Hover throttle 25–35 %, thrust-to-weight 8–10:1, top speed 130–170 km/h for the 5" preset (unit tests) |
| R-3 | Betaflight rate curves (Actual and Betaflight types) with expo, numerically identical to the firmware formulas | Table test against known values (e.g. 70/670/0 gives 670 deg/s at full stick) |
| R-4 | Rate-mode PID controller with feedforward, airmode and mixer saturation; acro-trainer tilt limit, Angle and Horizon modes for assisted lessons | Step response reaches 90 % of a 400 deg/s command in under 80 ms with under 12 % overshoot at 25 %, 50 % and 90 % throttle; no sustained oscillation up to 100 % throttle; a 300 deg/s knock is arrested within 60 ms and the attitude restored; stick directions are correct in world terms (`tests/directions.test.ts`) |
| R-5 | Secondary effects pilots feel: prop wash, ground effect, battery sag, drag, wind and gusts | Prop wash, ground effect, battery sag and wind can each be toggled and each has a test showing the expected change. Drag is always on and is tested through top speed and terminal velocity. Ground effect is checked quantitatively against its formula |
| R-6 | Collisions with terrain, gates, trees and structures; hard impacts end the flight, soft touches do not | Quad rests on the pad without jitter; a 10 m/s gate strike is a crash; a 1 m/s landing is not |
| R-7 | Battery model with capacity, sag and a low-voltage warning | On the 5" preset, to 80 % of a 1300 mAh pack: hover 7–11 min, freestyle (cruise near hover with a punch every 4 s) 3–5 min, race pace (throttle 15–95 %, mean 55 %) 2–3 min. Bands are estimates of typical real flight times, not sourced figures. Measured: 10.3, 4.9 and 2.5 min |

### Controls

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-8 | RC transmitters and gamepads through the Gamepad API, any axis order | A guided "move this stick" wizard produces a working Mode 2 mapping without typing axis numbers |
| R-9 | Per-axis calibration, inversion, and no forced deadzone for radios | Full stick travel maps to exactly -1..1; centre error under 1 % after calibration |
| R-10 | Keyboard fallback so the game is explorable without a controller, clearly labelled as not for training | All lessons are startable from the keyboard |
| R-11 | Arm / disarm discipline: throttle must be low to arm; arming is an explicit action | Arming with throttle above 5 % is refused with an on-screen reason |
| R-12 | Rates, camera tilt, FOV, throttle limit and flight mode are user-editable and persist | Values survive a page reload |

### Training

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-13 | A staged curriculum from first hover to race laps and basic freestyle, with mastery gating | Later stages unlock only after the previous stage is passed |
| R-14 | Each drill states its goal, scores the run on objective metrics and awards bronze / silver / gold | Thresholds are data, not code; a debrief screen shows every metric |
| R-15 | Metrics: time, gates, crashes, altitude and position error, throttle and stick smoothness, lap consistency, landing accuracy and touchdown speed | Each metric has a unit test on a synthetic flight |
| R-16 | Coaching: the debrief names the weakest metric and gives one specific correction | Every metric has at least one tip mapped to it |
| R-17 | Free flight in the full map with the selected quad and weather | Reachable from the main menu at any time |
| R-18 | Personal bests are stored and a ghost of the best run can be raced | Ghost replays the stored run within 0.2 m of the original path |
| R-19 | Real-world factors as drills: wind, battery management, video link degradation | Each is a selectable lesson modifier |

### Presentation

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-20 | Realistic outdoor scene: physical sky and sun, shadows, terrain, vegetation, structures, atmosphere | Screenshot review; no flat-shaded placeholder geometry in the default map |
| R-21 | FPV camera model: configurable uptilt and FOV, lens distortion, optional analog / digital link artefacts | Tilt 0–60 deg and FOV 90–170 deg adjustable in settings |
| R-22 | Betaflight-style OSD: voltage, mAh, timer, throttle, altitude, speed, mode, warnings | All fields update live |
| R-23 | Motor audio driven by actual motor RPM | Pitch tracks throttle with no audible stepping |
| R-24 | Runs at 60 fps or better on a mid-range laptop GPU, with quality presets | Low preset holds 60 fps on integrated graphics |
| R-25 | Line-of-sight and chase views in addition to FPV | View cycles with one key |

### Platform

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-26 | Runs in current Chrome, Edge, Firefox and Safari with no install and no account | `npm run build` output is a static site |
| R-27 | No external asset downloads at runtime; all art is procedural or bundled | Works offline after first load |
| R-28 | Physics, rates and scoring are covered by automated tests | `npm test` passes in CI-style headless run |

### Campaign and setting

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-29 | A war-torn setting on the existing map: road, ruined village, wrecked cars and trucks, a road block, power lines, craters, smoke; open ground and forest remain | Screenshot review; the map test counts its parts |
| R-30 | Ruins are built to be flown through: doorways, windows, an archway, a warehouse lane | A test flies a straight line through each tunnel with a quad-sized body |
| R-31 | A campaign of operations with a briefing and map, objectives, a result screen, and the next operation unlocking on completion | Seven operations; a browser run completes the first and sees the second unlock |
| R-32 | Mission tasks: fly a route, mark targets by holding the camera on them, destroy targets by flying into them, deliver by landing in a circle, return to base | Each has unit tests on the mission engine |
| R-33 | Threats that reward low, covered flying: sentry posts that need line of sight, and jammers that degrade the video link | Tests show a wall or terrain hiding the drone, and a jammer taking the link |
| R-34 | A limited number of drones per operation; a lost one is replaced at the launch point | Tested; seen in the browser run |
| R-35 | Score, one to three stars, a rank that rises with total score, and a choice of flight assist with a score multiplier | Tested; shown on the after-action screen |
| R-36 | Explosions, fire, smoke, sound and loss of picture when a drone is destroyed | Seen in the browser run |
| R-37 | Everything a mission places stands on clear, dry ground and can be reached | A test checks every target, marker, drop, post and mast of every operation against the map's colliders |
| R-38 | A third-person view that follows behind the drone so the drone is on screen, with a mark where the drone's own camera points (that is what marks a target). Chosen in Settings, on a mission briefing, in Free flight, or with C in flight, and remembered | Seen in the browser run: flight, a banked turn, and a wall right behind the drone (the camera stays outside the wall) |

### A gentler start (requested 2026-12-07)

The owner's report after playing: the throttle is too sensitive, hovering is too hard, and a beginner needs to be shown what to do.

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-39 | An Easy flight assist: the drone holds its height and levels itself. The throttle stick is a climb control (up climbs, down descends, at rest it hovers). It sits on the ground until a climb is asked for, lands when held down, and keeps a safe height over rising ground while hands-off. It is the default for operations and free flight and scores less than the other assists | Tests: climb rate, hands-off hover within 0.15 m, height kept within 1.2 m through full forward flight, a turn and a hard stop, descent and landing without damage, staying down after touchdown, gusty wind, a sagging battery, both airframes, and straight lines over the real terrain without touching it. Flown with real key presses in a browser run |
| R-40 | The manual throttle is less twitchy around the hover point (throttle expo, as in Betaflight), adjustable | Default 45 percent around the airframe's own hover throttle |
| R-41 | A guided first flight: one instruction on screen at a time, in the words of the control in use (keyboard, gamepad, radio): start the motors, climb, fly forward, turn (says which way), follow the markers, go home, land, stop the motors. It is the first entry of the campaign, is flown in Easy, and never stands in the way of the first operation | Unit tests of the coach for a clean flight, a quick pilot, a touch-down mid-lesson, a lost drone and a landing beside the pad; seen in a browser run |

### Content limits

These are requirements too, and they apply to every later change.

- The setting is fictional. No real country, force, place or event is named or shown.
- Nobody is modelled: there are no people in the world, as targets or otherwise.
  Targets are vehicles, stores and aerials; sentry posts are automatic.
- The game does not teach weapon employment. It contains no real munition data,
  no real attack profiles and no real electronic-warfare parameters. Jammers and
  sentries are game rules, not models of real systems.
- The claims about real-world skill transfer apply to the flight school only.

## Out of scope for the first release

- Multiplayer and online leaderboards (would need accounts and a server).
- A track editor.
- VR / goggles output.
- Photorealistic scanned environments.

## What the simulator deliberately does not claim

A simulator cannot teach LiPo safety, pre-flight checks, failsafe setup, local
airspace rules, or the fear of crashing something expensive. The game says so
on its "before your first real pack" checklist instead of pretending otherwise.
