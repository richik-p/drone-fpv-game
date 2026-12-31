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
| R-31 | A campaign of operations with a briefing and map, objectives, a result screen, and the next operation unlocking on completion | Ten operations after a tutorial (seven at first; three through buildings added with R-42); a browser run completes the first entry and reaches the after-action screen |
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
| R-39 | An Easy flight assist: the drone holds its height and levels itself. The throttle stick is a climb control (up climbs, down descends, at rest it hovers). It sits on the ground until a climb is asked for, lands when held down, and keeps a safe height over rising ground while hands-off. While the descent is held near the ground it brakes itself and slows the descent, so a landing made while still moving does not tip it over; over the lake it treats the water as the ground; a roof or a floor counts as somewhere to land. It is the default for operations and free flight and earns no assist bonus (the other assists earn x1.1, x1.25 and x1.5) | Tests: landing hands-off from 3, 6, 10 and 15 m/s forward and sideways, and with the forward key held; a hands-off hover over the lake; a landing on a roof; climb rate, hands-off hover within 0.15 m, height kept within 1.2 m through full forward flight, a turn and a hard stop, descent and landing without damage, staying down after touchdown, gusty wind, a sagging battery, both airframes, and straight lines over the real terrain without touching it. Flown with real key presses in a browser run |
| R-40 | The manual throttle is less twitchy around the hover point (throttle expo, as in Betaflight), adjustable | Default 45 percent around the airframe's own hover throttle |
| R-41 | A guided first flight: one instruction on screen at a time, in the words of the control in use (keyboard, gamepad, radio): start the motors, climb, fly forward, turn (says which way), follow the markers, go home, land, stop the motors. It is the first entry of the campaign, is flown in Easy, and never stands in the way of the first operation | Unit tests of the coach for a clean flight, a quick pilot, a touch-down mid-lesson, a lost drone and a landing beside the pad; seen in a browser run |

### More to do, less to read, and a world that reacts (requested 2026-12-07)

The owner's words: "have missions for game progression and also make some of the maps through building", "have a page for explaining the concept", "design the intro page less text and buttons that look cooler but keep this serious vibe", "make the drone crashing etc more realistic", "make the water and trees more realistic especially on crashes etc like falling into water, splashes etc, trees breaking branches".

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-42 | Operations flown through and inside buildings, at three levels of difficulty, placed so the campaign gets harder step by step | Open House (route through the shed and the warehouse), Stock Take (targets that can only be seen through a doorway or from inside, and a landing between the legs of the water tower), Inside Job (targets parked inside buildings). Tests: every leg clear, indoor targets walled in, a way in and a hidden place to look from for each, none can be hit through a wall |
| R-43 | A target cannot be marked through a wall that stands close to it | The sight line is checked up to the target's own surface; a test puts a thin wall one metre in front of a truck |
| R-44 | A title screen with little text: the name, the rank, one main button that says what it will start, three more for Operations, Flight school and Free flight, and a small row for Controller, Settings, How it works and Full screen. Operations and Flight school have their own screens | Screenshot review at 1280x720, 900x600 and 390x844; the browser checks reach a mission and a lesson through it |
| R-45 | A "How it works" page: what the game is, the two sticks with their keys, the four assists, the keyboard table, radios and gamepads, how operations work, what the flight school is, and what is not known (skill transfer; progress is kept in the browser) | Reachable from the title screen and from the pause menu; screenshot review |
| R-46 | Water is a surface. A drone that goes in is lost: it splashes, is slowed hard, sinks slowly and stops sending a picture. Skimming just above it does nothing | Tests: entry crashes with reason `water`; a pass 1 cm clear does not; the wreck sinks at 0.15 to 0.7 m/s; dry ground is unaffected; the campaign counts the drone as lost. Pictures of the splash and of the picture going murky |
| R-47 | Trees are a trunk and foliage. The trunk is solid. The edge of a crown can be flown through: it slows the drone, knocks it about and strips leaves. Going in fast or deep breaks the drone. Sentries still cannot see through a crown | Tests: trunk hit crashes; an edge chord at 5 m/s slows it without a crash; a run into the middle crashes; line of sight through a crown is still blocked. Pictures of a tree hit and of a brush |
| R-48 | Crashes look and sound like crashes: debris, dust or sparks, a wreck with missing props and a thin smoke, the on-board picture tearing and, after the hardest hits, dying; light knocks give a tick and a jolt; each kind of surface has its own sound | Pictures of a ground crash, a wall hit in first person and a hard wall hit. Every sound renders without error and is not silent. Not heard by ear |
| R-49 | The lake looks like water: sky reflected at low angles, clear shallows going to dark depth, a foam line and a wet bank | Before and after pictures from the same three viewpoints |

Asked for and not done: a pass on how the trees themselves are drawn. "Better rendering" in general has no acceptance test; R-49 and the effects of R-46 to R-48 are what was done under it.

### Flight recording and replay (requested 2026-12-07; plan in `telemetry-plan.md`)

| ID | Requirement | Accepted when |
| --- | --- | --- |
| R-50 | Every flight is recorded: the controls exactly as flown, the state 50 times a second, and what was done to the quad from outside (put on the pad, armed, disarmed), with what was flown, on which settings and with what result | Tests of the file format (written and read back bit for bit; refuses a wrong or cut file) |
| R-51 | A recorded flight flown again from its controls is the same flight, exactly | Tests in rate mode and Easy, at 30, 60 and 144 frames a second, in wind, on both airframes, through a crash and a fresh drone, a disarm in the air, and trees on the real map: every number of the final state equal. A browser run against a live keyboard flight: difference 0 |
| R-52 | The pilot can watch the flight just flown: from the after-action screens and the pause menu, with a time bar, speeds from a quarter to four times, first or third person, and their own sticks shown | `tools/replay-test.cjs` |
| R-53 | The pilot can save the recording to a file | The browser run saves it, unpacks it and finds the same run id |
| R-54 | A pilot name, and nothing else, is the account. Flights are recorded and sent only for someone who has entered one, and the pilot screen says what is recorded, that it goes to a research study and that scores are public | Browser run: with no name a flight sends nothing; the notice is on the pilot screen |
| R-55 | Every flight of a named pilot (3 s or more, motors started) is sent to the lab's database with its recording: completed, failed and abandoned alike | Uploader tests; browser run with a stand-in database checks the rows and unpacks the file |
| R-56 | A flight is never lost to a bad connection: it waits in the browser and is sent later, across reloads | Uploader tests (no connection, 5xx, a database not yet set up); browser run goes offline, reloads and comes back |
| R-57 | The game's public key can add pilots, flights and recordings and read the leaderboard, and can do nothing else: recordings are private to the lab | `tests/schema.test.ts` runs the real script in Postgres and tries each thing as the public role |
| R-58 | A public leaderboard: each pilot's best completed flight of each operation | Browser run; the view's columns are checked in the schema test |
| R-59 | The lab can export the stored flights as a dataset: per flight, a NumPy table of state, goal and action at 50 rows a second; an index with each pilot's attempt numbers, outcomes and scores; a data sheet | `tests/dataset.test.ts`; `npm run export:selftest` runs the real export against a stand-in database and loads the tables with NumPy |
| R-60 | Every exported flight is checked by flying it again from its controls, and the verdict is in the index | Tests: exact for a flight of this build; a tampered state track is found; an inexact flight is not flown |
| R-61 | Strike stages are never exported: not their rows, not the 150 ms before them, and not an operation that is nothing else | Tests on a mixed operation, on an all-strike operation, and that every stage of every operation is one of the five known types |
| R-62 | The secret key that the export needs is never in the game or the repository | It is read from an ignored file or the environment; the command refuses the public key and says where the secret one goes |

### The workshop (requested 2026-12-07; plan and what was built in `workshop-plan.md`)

| ID | Requirement | Checked by |
| --- | --- | --- |
| R-63 | A drone is built from parts named by specification, on one of five airframes with nine slots. A part sets physical inputs (KV, stator, diameter, pitch, blades, cells, capacity, resistance, grams); it never sets a statistic | `tests/parts.test.ts`: the catalogue is whole, every level opens something; trade-off tests (more KV, more pitch, bigger pack, fewer cells, Li-ion) |
| R-64 | The stock five-inch build is the reference aircraft, number for number, and the flight school flies reference aircraft only | Test compares every number; lessons do not go through the workshop |
| R-65 | The figures a pilot is shown are worked out from the flight model and agree with flying it | Tests fly seven builds in the simulation: thrust to weight on a thrust stand within 8 %, hover time from the current a hover draws within 10 % |
| R-66 | No part is better than another of its slot in every way, and every part's card can name a gain and a cost | Tests over every slot of every airframe |
| R-67 | Every stock build, blueprint and single-part change can fly: it arms, takes off, holds a hover, answers the stick and lands on the Easy assist. A build that cannot lift itself is refused, with the reason | Tests in the simulation for all of them; the refusal is tested with an invented weight |
| R-68 | Airframes level by being flown and levels open parts; airframes are opened by what the pilot has done. Nothing is bought, waits on a clock or depends on chance | `tests/workshop.test.ts` |
| R-69 | Five builds are kept per airframe, with blueprints and finishes; they survive a reload, and stored data that is broken or names parts that no longer exist | Tests |
| R-70 | The workshop screen: the drone on a bench with a callout on every slot; part cards that say what they gain and cost against the build as it is; bars that preview a change; a test flight | Browser run: `tools/workshop-test.cjs` (locked parts refused, parts fitted by clicking cards, the preview on the bars, the build kept over a reload, a test flight); `tools/workshop-shot.cjs` checks the layout at three window sizes |
| R-71 | Functional parts take effect in flight: toughness, GPS position hold on the Easy assist, a camera that marks from further, a cargo hook that delivers from a hover, picture range and lateness by link | Tests for each, in the simulation and the mission logic |
| R-72 | A flight on a build is recorded with its parts and the flight model's numbers it came to, re-flies exactly from them even after the catalogue changes, and is named in the database row and the export without a change to the database | Tests on all five airframes, with the catalogue altered between flying and re-flying |
| R-73 | Parts respect the content limits below: nothing that is or carries a weapon, and link parts are rules of the game with no real radio or jamming figures | A test on the catalogue's words; review |
| R-74 | The drone that is drawn, and its sound, follow the build | `tools/bench-shot.cjs`: screenshots of every airframe and of loaded builds, looked at. The sound's pitch follows the blade count in code; nobody has listened to it |
| R-75 | The leaderboard says which aircraft a flight was flown on and offers a board of flights on the stock five-inch only. It keeps working on a database that has not been brought up to it | `tests/schema.test.ts` in a real Postgres (a build and a stock racer do not count on the stock board; the upgrade script can be run twice); `tests/upload.test.ts` (an older database: the board without aircraft, and a plain refusal for the stock board) |
| R-76 | The lab can pin a recruited pilot to the stock five-inch with a link; the recording and the export say so | Browser run in `tools/workshop-test.cjs`; the `study` column of the export's index |
| R-77 | With a GPS, on the Easy assist, a drone that loses its picture to a jammer flies itself back toward the pad instead of being lost, once per drone. What it flies is recorded, marked, and kept out of the exported data | Tests: the rule (once, per drone, ends when the picture holds or at the pad); the drone flying itself home in the simulation from four positions and headings; the export dropping exactly the marked stretch. Browser run: `tools/rescue-test.cjs` in the jammer of Blackout, with and without a GPS |
| R-78 | A flow sensor and rangefinder: on the Easy assist, position hold near a surface, height hold over roofs and floors, motors that stop when held down after a landing. It shares the avionics slot with the GPS, so a build has one or the other | Tests: over a roof with and without it; near and far from a surface; landing with and without it; an exact re-fly of a landing on a roof |
| R-79 | Supplies have weight: a delivery's drone carries what is still to be delivered and is lighter after each drop. A loaded flight re-flies exactly, the export says what was carried row by row, and the briefing warns when a build cannot carry it | Tests: weight in the flight model (the same thrust moves more mass; things fall alike), height hold under load, the mission's load through deliveries and a lost drone, an exact re-fly with loads taken on and set down, the table's `load` column, and that the stock five-inch carries every operation's supplies. Browser run: `tools/supplies-test.cjs` |
| R-80 | On the Easy assist an aircraft takes off from the pad when a climb is asked for, whatever it carries | Test: empty and with one, two and three deliveries on board, a metre up within a second. (Found by R-79: before, the take-off got half its thrust, and only an empty aircraft left the ground.) |
| R-81 | Nobody reaches the game without a pilot name. A new pilot must take a name nobody has: one in use is refused, and they are told to say they already have it or to pick another. A returning pilot must give a name that exists: one nobody has is refused, not created. The gate does not say that flights are recorded (owner, 2026-12-31; it did before); the pilot screen behind it does. If the database cannot be reached it offers a retry or flying unrecorded (supersedes the optional name of R-54) | `tests/gate.test.ts` (every path, including an older database and an unreachable one); the database function in a real Postgres (`tests/schema.test.ts`: answers for one name, lists nothing, creates nothing); browser run `tools/upload-test.cjs` against a stand-in |
| R-82 | The export can write, for each flight, every quantity of the flight model at up to every tick: rotor speeds, thrust per rotor, specific force, angles, current. It is made by flying the recording again, only for flights that fly again as recorded, with the same rows left out as in the other table. The data sheet says plainly that this is simulator data and what it does and does not support | `tests/dataset.test.ts`: the full table agrees with the stored track where both have the instant; the accelerometer column equals thrust over mass in the air; rows at every tick; nothing of a strike stage; no full table for a recording whose track does not belong to its controls. `npm run export:selftest` makes them and loads them with NumPy |
| R-83 | The export can write the flights for someone training a control policy: robotics axes, the command as collective thrust and body rates, the aircraft as a file another simulator can be set up with, and each task's geometry. The same rows are left out as in the other tables | `tests/learn.test.ts` (15 tests): the axes there and back and with the attitude; the thrust map both ways; the mixer turns the right way about each axis; the goal as the drone sees it; the task file against the world; nothing of a strike stage, in the table or the task file. `npm run export:selftest` makes the folder through the real export and loads it with NumPy |
| R-84 | The aircraft built in MuJoCo from that file flies as it does in the game | `python -m sticktime.parity`: 17 reference flights on four aircraft, from the game's simulator, flown in MuJoCo from the same motor commands and from the same rate commands. They must end within 0.1 mm; they end within 0.00000002 m. With the aerodynamics taken out the same check fails by metres, so it has teeth (`python/tests/test_parity.py`) |
| R-85 | Recorded flights can be used in MuJoCo: as states to start from, as paths another aircraft follows, as (observation, action) arrays; and there is a Gymnasium environment whose action is thrust and body rates | `python/tests/test_flights.py`: recorded commands stay on the path for the recorded aircraft and leave it on a heavier one; a path is followed on a changed aircraft and the commands written are that aircraft's; the environment starts where pilots were, and a scripted pilot gets round a course through it; the packed arrays are what the environment sees. On flights flown by a script: **no pilots' flights have been through it** |
| R-86 | A flight is not called "diverged" because a fresh drone was put down on the tick a sample is taken | `tests/dataset.test.ts`: such a flight checks exact, and its full-rate table has no row of the old drone under the new one's name. Before the fix about one fresh drone in twenty lost its flight's full-rate table this way |
| R-87 | During an operation the pilot is spoken to: at the start, at each stage, when a sentry sees the drone, when the picture goes, when a drone is lost and replaced, about the battery and the clock, and with a hint when nothing has been done for a while. Each line shows who said it. A line that matters cuts in; no line is repeated at once; none stays longer than it takes to read | `tests/radio.test.ts` (20 tests on the logic). `tools/voices-test.cjs` in a browser: Ops at the start with the operation's own words, Kestrel on being seen, the loss and the fresh drone, the last word on the debrief |
| R-88 | The radio changes nothing in the flight. Which wording is used is decided by a seed; each line said is noted in the recording | A flight with the radio talking flies again exactly (`tools/voices-test.cjs`); the same flight of the same operation hears the same lines (test) |
| R-89 | Every line fits the strip, is said by one of the cast, and keeps to the fiction: nobody named, shown or hurt, nothing about real weapons | Tests over every general line, every operation's lines and every briefing |
| R-90 | Before an operation the pilot can plan it: the pad (where there are several), a route drawn on the map, the height, a battery level at which to be called home. A suggested route is always there. The plan is kept for next time | `tests/plan.test.ts`; `tools/plan-test.cjs`: add, drag and remove a point, another pad, height, the call home, stored |
| R-91 | The plan screen says what a route costs, and what it says is what the flight finds: length, time and battery on the build to be flown; seconds in view of each sentry and how far its bar fills; time in a jammer; distance beyond the picture's range; metres through anything solid | A test moves a stand-in drone along a route through the mission's own logic and compares: seconds in view within 0.8 s, the bar within 0.12. Tests for each warning |
| R-92 | A pad the pilot may choose is on dry land, clear, outside every jammer and out of sight of every sentry post, on the ground and two metres up | A test over every operation and pad. (An operation's own pad is exempt: two are in a post's view, as they were before) |
| R-93 | Launched from another pad, the whole operation follows: home, a fresh drone, the GPS return. The plan is in the recording, and the export takes "home" to be the pad that was chosen | Test on the mission; `tools/plan-test.cjs`: the drone is on the chosen pad, the recording holds the plan, the flight flies again exactly |
| R-94 | In flight a small map shows the route and the drone; the debrief sets the route planned beside the track flown, with distance, time and seconds in view of each | `tools/plan-test.cjs`, screenshots looked at |
| R-95 | Scenes: the first launch of an operation shows its title over the valley, the route from above and the drone on its pad; a lost drone is seen from outside while the next is put down; a finished operation shows its best moments again from beside them. Enter, the arm switch, Space or Esc skips one; a retry has none; a setting turns them off | `tests/cutscene.test.ts` (10 tests); `tools/scene-test.cjs` in a browser, screenshots looked at |
| R-96 | The simulation does not run during a scene, and a scene's camera is never inside the ground or anything solid | Browser: no ticks recorded while the launch scene played. Test: the launch scene of every operation from every pad, sampled 25 times a second |
| R-97 | Nothing of a strike stage is shown again: no moment of one in the ending scene, and no outside view of a drone that was flown into its target | Tests on the highlights; the outside view is not taken for that kind of loss (code, one line) |

### Content limits

These are requirements too, and they apply to every later change.

- The setting is fictional. No real country, force, place or event is named or shown.
- Nobody is modelled: there are no people in the world, as targets or otherwise.
  Targets are vehicles, stores and aerials; sentry posts are automatic.
  (People speak on the radio, by call sign. That is all there is of them: no
  figure, no face, no name.)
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
