# Sticktime FPV

An FPV drone game that runs in a browser, with a flight school inside it.

**Play it: https://richik-p.github.io/drone-fpv-game/**

- **Operations:** a guided first flight and a campaign of ten missions through
  a war-torn valley. Scout a road block, fly through a shed and a warehouse,
  find things hidden in a ruined village, run supplies past a sentry post, go
  inside buildings to find and hit what is kept there, fly a timed line
  through doorways and an archway, knock out jammers and fuel trucks, stop a
  convoy. Limited drones, a score, stars and ranks.
- **Flight school:** 22 lessons that teach real FPV flying in acro (rate) mode,
  with Betaflight's rate curves on a flight model stepped at 1 kHz, ideally
  with your own radio plugged in over USB. You pass by flying well, not by
  logging hours.

Both use the same flight model. A new player starts in the **Easy** assist,
where the drone holds its height and levels itself, and takes less help as it
gets comfortable. The campaign is fiction: no real conflict is shown, nobody
is modelled, and the things to find and hit are vehicles, stores and aerials.

No install for players, no email or password (a pilot name is the whole
account), no downloads at run time: every texture,
tree, building and sound is generated in the page.

![A strike run on a fuel truck at the road block](docs/strike.png)

![The ruined village from the air](docs/village.png)

![The meadow beside the flying field, seen through the FPV camera](docs/meadow.png)

## Run it

Built and tested with Node 22.

```bash
npm install
```

```bash
npm run dev
```

Then open http://127.0.0.1:5173.

To make a build you can host anywhere as static files:

```bash
npm run build
```

The site is in `dist/`. To get the whole game as one HTML file that opens
with a double-click:

```bash
npm run build:single
```

That writes `dist-single/index.html`.

## Host it on GitHub Pages

`.github/workflows/pages.yml` tests and builds the game on every push, and
publishes it from the repository's default branch. It needs one setting, once:
in the repository on GitHub, open **Settings**, then **Pages**, and under
**Build and deployment** set **Source** to **GitHub Actions**. After the next
run of the workflow the game is at
`https://<your-user>.github.io/<repository>/`. Until that setting is made the
address shows "page not found".

If you change the default branch after Pages is on, also allow the new branch
under **Settings**, **Environments**, **github-pages**; GitHub only lets the
branches listed there deploy.

A page hosted this way is an ordinary web page, so a gamepad or a radio works
on it (which is not certain for an embedded page).

## Controls

The game has four flight assists, chosen on a mission briefing or in Free
flight. **How it works** on the title screen explains them with a diagram.

| Assist | What it does | Score |
| --- | --- | --- |
| Easy | Holds its height and levels itself. Push to climb, let go to hover. Brakes and slows itself for a landing | x1 |
| Self-levelling | Levels itself, but the throttle is yours: nothing holds the height | x1.1 |
| Acro with tilt limit | Rate mode; cannot tip past 55 degrees | x1.25 |
| Full acro | Rate mode with nothing held back, as real FPV quads are flown | x1.5 |

### Keyboard

| Key | In Easy | In the other assists |
| --- | --- | --- |
| W / S | Climb / descend; let go to hover | Throttle up / down (it stays where you leave it) |
| A / D | Turn left / right | Yaw left / right |
| Arrow keys | Fly forward, back and sideways | Pitch and roll |
| Shift | Faster | Full stick instead of partial |
| X | Not needed | Throttle to zero |
| Enter | Start / stop the motors | Arm / disarm |
| R | Reset to the pad (restarts a lesson or an operation) | same |
| C | View: first person (FPV), third person, from the ground | same |
| Esc or P | Pause | same |
| F | Full screen | same |

In Easy the drone stays on the ground until you ask it to climb. To land, hold
the descent until it is down. The keyboard is fine in Easy; in the other
assists it is only good for a look around, because keys are on or off and a
quad's throttle is not.

### Radio or gamepad

**Use a real radio if you have one.** That is the point of a trainer: your
thumbs learn the gimbals you will fly with.

1. Plug the radio in by USB and choose joystick mode when it asks (on EdgeTX:
   "USB Joystick (HID)").
2. Move a stick or press a button. Browsers only show a controller after it
   has been used.
3. Open **Controller** on the title screen and follow the prompts. You move
   one stick at a time; nothing has to be typed, and the axis order of your
   radio does not matter. You can assign an arm switch.

A gamepad works too. Its throttle stick springs back to the middle: in Easy
the middle is "hold this height", up climbs and down descends; in the other
assists the middle is zero throttle and fully up is full.

Outside Easy, arming follows Betaflight's rules: the throttle must be at the
bottom and the quad level, and an arm switch that is already on must be
switched off first.

**Third person.** Press C in flight, or pick **View** in Settings, in Free
flight or on a mission briefing, to fly from behind the drone and see it. The
ring on screen shows where the drone's own camera points; that is what marks a
target. The choice is remembered. First person is what a real FPV pilot sees,
so use it when you are practising for a real quad.

![Third person: the drone seen from behind, with the aim ring](docs/third-person.png)

## What is in it

- **Basic Training:** the first entry of the campaign. A card on screen gives
  one instruction at a time, in the words of the control you are holding:
  start the motors, climb, fly forward, turn, follow the markers, go home,
  land. It never stands in the way of the first operation.
- **Supplies weigh something.** On a delivery the drone carries what is still
  to be dropped (120 g each) and gets lighter as it goes. The briefing says
  how much, and warns when your build is short of thrust for it.
- **Operations:** ten missions, each with a briefing, a map drawn from the
  game's own data, and an after-action score sheet. Tasks are flying a route,
  marking targets by holding the camera on them, destroying targets by flying
  into them (which uses up the drone), landing supplies in a circle, and
  getting home. Three of them (Open House, Stock Take, Inside Job) are flown
  through and inside buildings. Sentry posts shoot down a drone they can see
  for long enough, so buildings, trees and low flying matter; jammers eat the
  video link.
- **A radio, and four people on it.** Ops gives the tasks, Bench looks after
  the aircraft, Kestrel watches from the hill, Rook is the other pilot. They
  are voices: nobody is shown. A briefing is those people talking, and
  pointing at a line rings what it is about on the map. In flight a strip
  says who is speaking: Kestrel calls a sentry that has seen you, Bench the
  battery and the fresh drone, Ops each stage and the clock. Every operation
  has its own lines. Words on screen and the click of a radio; no recorded
  voices.
- **A plan before the flight.** "Plan the flight" on a briefing opens the map.
  Choose the launch pad where there is more than one, draw your route, set the
  height and a battery level at which to be called home. The screen says what
  the route costs on your build: distance, time, battery, how long a sentry
  can see it, where the picture will be weak, whether it goes through a wall.
  A suggested route is there from the start, so planning can be skipped. In
  flight a small map shows the route; the debrief sets the route you planned
  beside the track you flew.
- **Scenes.** The first time you launch an operation: its title over the
  valley, your route from above, then the drone on its pad. A lost drone is
  seen from outside while the next is put down. After an operation you
  finished, its best moments again from a camera beside them. Enter skips any
  of it, a retry goes straight to the pad, and Settings turns them off. No
  video: the scenes are made from the operation and from your own recording.
- **The valley:** open fields, forest, a lake, a road, a ruined village whose
  buildings can be flown through, a road block, wrecked cars, trucks, buses
  and armour, power lines to avoid, craters and smoke.
- **Crashes that look like crashes:** a hard hit throws off bits of prop and
  frame, raises dust, and leaves a wreck with missing props and a thin smoke;
  the on-board picture tears, and dies after the hardest hits. Light knocks
  tick and jolt the picture. Each kind of surface has its own sound.
- **Water and trees:** the lake is a surface: a drone that goes in makes a
  splash, sinks slowly and is lost. Tree trunks are solid, but the leaves are
  not: clipping the edge of a crown slows the drone and strips leaves, going
  in fast or deep breaks it.
- **Flight school:** 22 lessons in 7 stages, from the first hop to a checkride:
  hover, turns, circuits, gates, wind, battery management, a bad video link,
  rolls, flips, split-S, power loops and race laps. Each lesson says what to
  do and why it matters on a real quad, scores the run on measured things
  (landing speed, height error, missed gates, lap spread and so on), awards
  bronze, silver or gold, and tells you what to work on. The next lesson opens
  when you reach the standard.
- **Acro from lesson one.** Early lessons use a tilt limit (Betaflight's acro
  trainer) that stops the quad tipping over without levelling it, so there is
  nothing to unlearn. It fades out as you progress.
- **Free flight** over the whole map with either quad (5-inch freestyle or a
  75 mm whoop), any assist, wind and battery on or off, starting at the field,
  the village, the road or the road block.
- **Settings to match your quad:** rates (paste the output of `diff` from the
  Betaflight CLI to import them), throttle limit and throttle curve, camera
  tilt, field of view, lens curve, and an optional video-link delay.
- **Pilot name and leaderboard:** the game opens on a gate that asks who is
  flying. Every flight is recorded under that name and sent to a research
  study, and best scores are public; the gate does not say so, the **Pilot**
  screen behind it does.
  A new pilot takes a name nobody has (a name in use is refused, with both
  ways on: "I already have a name", or pick another). A returning pilot gives
  the name they have (a name nobody has is refused, not turned into a new
  account by a typing mistake). The name is the whole account: no email, no
  password, the same name on any device. If the flight database cannot be
  reached, the gate offers a retry or flying without recording.
- **Replay:** watch the flight you just flew, from the after-action screen or
  the pause menu: time bar, slow motion, first or third person, your own
  sticks on screen. **Save to a file** keeps the recording.
- **The workshop:** build the drone you fly. Five airframes (a five-inch
  freestyle quad, a 75 mm whoop, a ducted 3.5-inch camera ship, a five-inch
  racer, a seven-inch long-range quad) and nine slots: motors, props, battery,
  arms, protection, video link, aerials, avionics, payload. Parts are named by
  their specification, as builders name them ("2207 · 1950 KV", "5.1 × 4.3 ×
  3", "6S · 1300 mAh"). A part does not carry a bonus: it changes the weight,
  the thrust, the drag or the current of the aircraft, and the flight model
  does the rest. Each part's card says in green what it would gain and in red
  what it would cost against the build on the bench, and seven bars (speed,
  punch, agility, control, endurance, toughness, link) show the change before
  you fit it. An airframe earns experience when you fly it and its levels
  open its parts; nothing is bought and nothing waits on a clock. Five builds
  are kept per airframe, with ready-made blueprints for those who would
  rather not choose. Some parts do things: prop guards survive a knock that
  breaks a bare frame, a GPS makes the Easy assist stop and stay when you let
  go and flies a jammed drone back out by itself once, a flow sensor does the
  holding indoors and keeps its height over roofs and floors, a camera marks targets from further away, a cargo hook delivers from a
  hover, more transmitter power keeps the picture clear further out.
  Operations and free flight fly your build; the flight school and the guided
  first flight always fly the reference drone. Details and sources:
  [`specs/workshop-plan.md`](specs/workshop-plan.md).
- **Ghosts:** your best run of each lesson is saved and flown alongside you.
- **Before your first real pack:** a checklist for the things a simulator
  cannot teach (in Flight school).

Progress and settings are kept in the browser's local storage on your device.

## What is and is not verified

Checked here:

- 533 automated tests (`npm test`), and 14 more in Python for the MuJoCo side (`npm run learn:check`): rate curves, step response, hover point,
  top speed, battery endurance, prop wash, ground effect, wind, crash rules,
  frame-rate independence, stick directions, controller mapping, rates import,
  every scoring metric, gate logic, trick detection, progress, a scripted
  pilot that flies all 22 lessons, the mission engine, the campaign against
  the real map (every target and marker stands clear, every target can be seen
  or reached, a quad fits through every tunnel, indoor targets cannot be seen
  or hit through a wall), the Easy assist (hover, climb, landing with and
  without speed, rising ground, the lake, a roof, wind, a sagging battery),
  the tutorial's coach, the water and tree rules, and flight recording (the
  file format, and that a recording flown again from its controls is the same
  flight to the last digit), sending flights (order, retries, what is kept
  and what is dropped), the database script's access rules, run in a real
  Postgres, the export (tables, goals, the strike stages left out, the
  re-fly check), and the workshop: the stock five-inch build is the reference
  drone number for number; every stock build, blueprint and single-part
  change takes off, hovers and lands; the figures on the bench agree with
  flying the build (thrust on a thrust stand, hover time from the current a
  hover draws); no part beats another of its slot at everything; guards, GPS
  hold, GPS return, camera, hook and link do what their cards say; levels,
  unlocks and saved builds; and a flight on any build re-flies exactly from the numbers
  stored with its recording, even after the catalogue is changed.
- Browser runs in headless Chromium with software rendering: the tutorial from
  the pad to the landing with every instruction checked, the Easy assist flown
  with real key presses, every menu screen, the whole lesson flow, controller
  setup and a flight with a simulated radio, the campaign (a strike and a
  sentry shoot-down), pictures of a splash, a tree hit, a ground crash and
  a wall hit, a recorded flight checked against the live one, replayed and
  saved to a file, flights sent to the real database with the
  leaderboard read back, and the workshop from the title screen to a test
  flight (locked parts refused, parts fitted by clicking their cards, the
  build flown, position hold holding, the recording carrying the build and
  re-flying exactly, experience earned). See `tools/`.
- The owner has heard the motor sound and the original effects on their own
  machine and found them good.

Not checked:

- **The new trees have not been timed on real graphics hardware.** They have
  more foliage than before; in the software renderer the frame rate with a
  forest in view did not change.
- **The workshop's part figures are estimates** of typical parts of each
  class (masses, KV, propeller coefficients), fitted so that the stock
  five-inch is the reference drone. They have not been checked against
  thrust-stand data. The tests check behaviour: the trade-offs go the right
  way, and two builds land where published figures for their class say (a
  ducted camera ship at about 3.3 to 1 for under five minutes; long-range
  cells for about half an hour).
- **Nobody has played with the workshop by hand.** How fast levels come, which
  part opens when, and whether any build is simply the best are first guesses.
  The interface sounds have not been heard by anyone.
- **Take-off on the Easy assist is brisker than it was.** A fault that gave
  the take-off half its thrust is fixed; the tutorial and the other browser
  runs pass with it, but nobody has felt the difference by hand.
- **Flights recorded on the Easy assist before 2026-12-10 will not re-fly
  exactly** from the pad, because of that fix. Their recorded tracks are
  what happened; only the re-fly check will say "diverged".
- **The GPS return saves a drone from a jammer, not from a sentry.** In
  Needle it flew itself out and handed back; in Blackout, where a sentry
  watches the jammer, the returning drone was seen and shot down. Whether
  that makes the part worth carrying there is untested by a person.
- **The gate has only met a stand-in database.** Every path through it is
  run in a browser against a stand-in; the live database does not have the
  function it asks until `supabase/pilot-exists.sql` is run, so in production
  the fallback path is what is in use today.
- **Anyone can enter anyone's name.** A name is the whole account and there
  is no password, by the owner's decision. The gate stops accidents (two
  people picking the same name without knowing), not impersonation.
- **The study link and the stock-only leaderboard have not been used by
  anyone.** The link is checked in a browser run; the stock board is tested
  against a real Postgres, and does not exist in the live database until its
  owner runs `supabase/leaderboard-builds.sql`.
- **An export of real pilots' flights.** The export has been run against the
  real database by its owner, on test flights only.
- **Nobody has read the radio lines in play.** Each is checked to fit the
  strip and to be set off by the right thing; whether they are too many, too
  few or simply annoying needs a person flying.
- **How the scenes look on a real graphics card.** They were looked at in
  screenshots from a software renderer running at a tenth of real time. Their
  pacing has not been seen at speed.
- **Nobody has played the campaign by hand.** Par times, star thresholds and
  the strength of sentries and jammers are first guesses. Most operations have
  not been completed end to end, though tests show each task is possible.
- **How the Easy assist feels.** Its climb, turn and tilt rates were chosen
  without anyone flying it by hand.
- **No real radio or gamepad has been plugged in.** The mapping logic is
  tested against simulated devices only.
- **Frame rate on real graphics hardware has not been measured.** The default
  quality is medium, and it steps down by itself if the frame rate stays under
  50 fps. Aim for 60 fps or more; a low frame rate teaches the wrong timing.
  The new water costs a little more per pixel on every quality level.
- **The impact, splash and rustle sounds have not been listened to.** Each was
  rendered and found not silent; that is all.
- **The airframe numbers are estimates**, not measurements of a particular
  quad (mass, inertia, thrust, drag). What is taken from Betaflight's
  documentation or source, and what is estimated, is listed in
  `specs/design.md` under "Where the numbers come from". The water, foliage
  and crash thresholds are game rules chosen by trying them.
- Nobody has measured whether skills learned here transfer to a real quad. No
  controlled study has done that for any acro FPV simulator; see the report.
  The Easy assist in particular is nothing like flying a real FPV quad.

## Where things are

| Path | What |
| --- | --- |
| `specs/requirements.md` | What the game must do, with acceptance checks |
| `specs/design.md` | Architecture, flight model, decisions and their reasons |
| `specs/tasks.md` | Task list with status and a log |
| `specs/telemetry-plan.md` | Plan for usernames, stored flight data and a leaderboard, with the owner's decisions |
| `specs/workshop-plan.md` | The workshop: what was built, the parts and their sources, the measured figures of every build, what it means for the lab's data |
| `specs/policy-training-plan.md` | How the recorded flights can be used with a physics simulator to train drone control policies: what is built (the MuJoCo model, the learning export) and the steps that are not |
| `specs/missions-plan.md` | Operations that play like a full game: what is built (the radio and its cast, the plan screen, cut scenes) and the steps that are not (a valley that moves, new kinds of stage) |
| `reports/` | Research report on FPV training simulator design |
| `research_notes/` | The notes behind the report, with what could be verified |
| `src/sim/` | Flight model: rates, controller (with height hold), motors, aerodynamics, battery, contacts, water and foliage; the map and its war-zone generator |
| `src/game/` | Campaign: mission engine, the operations, the radio and its lines, the pilot's plan and what a route costs, cut scenes, the tutorial's coach, ranks, settings |
| `src/training/` | Lessons, session logic, metrics, tricks, ghosts, progress |
| `src/telemetry/` | Flight recording: the run format, the recorder, flying a run again from its controls; sending runs to the database; the export, with its tables for learning |
| `python/` | The game's aircraft in MuJoCo, checked against the game; tools that fly recorded flights there; a Gymnasium environment. Its own README says how |
| `supabase/schema.sql` | The database: pilots, flights, the private store of recordings, the public leaderboard, and who may do what |
| `src/input/` | Gamepad API, mapping wizard, keyboard |
| `src/render/` | three.js scene: terrain and water, trees, grass, sky, effects, FPV lens |
| `src/audio/` | Motor sound from rotor speeds; impact sounds |
| `src/ui/` | Menus, HUD and OSD |
| `src/main.ts` | Frame loop and screen flow |
| `tests/` | Unit and end-to-end tests |
| `tools/` | Browser checks and build helpers |

`src/sim/`, `src/game/` and `src/training/` never touch the renderer or the
DOM, which is why whole lessons and missions can be flown in tests without a
browser.

## Browser checks

These need the dev server running and Playwright with Chromium available.

```bash
node tools/tutorial-test.cjs shots
```

```bash
node tools/campaign-test.cjs shots
```

```bash
node tools/fly-lesson.cjs shots
```

```bash
node tools/radio-test.cjs shots
```

```bash
node tools/keyboard-test.cjs shots
```

```bash
node tools/replay-test.cjs shots
```

```bash
node tools/upload-test.cjs shots
```

```bash
node tools/workshop-test.cjs shots
```

```bash
node tools/workshop-shot.cjs shots
```

```bash
node tools/bench-shot.cjs shots
```

```bash
node tools/airframes-test.cjs shots
```

```bash
node tools/rescue-test.cjs shots
```

```bash
node tools/supplies-test.cjs shots
```

```bash
node tools/voices-test.cjs shots
```

```bash
node tools/plan-test.cjs shots
```

```bash
node tools/scene-test.cjs shots
```

```bash
node tools/crash-shot.cjs splash shots
```

Each writes screenshots to the folder you name and prints what it saw. Set
`BASE_URL` to test another address, for example a `vite preview` of the build.
`airframes-test.cjs` test-flies each of the five airframes.
`rescue-test.cjs` puts a drone in the jammer of Blackout with and without a
GPS.
`voices-test.cjs` checks the radio and the spoken briefing, `plan-test.cjs`
the plan screen through to the debrief, and `scene-test.cjs` the cut scenes
(it is the only one that runs with scenes on, and it is slow).
`workshop-shot.cjs` photographs every state of the workshop screen at three
window sizes; `bench-shot.cjs` photographs the drone itself, built several
ways. `crash-shot.cjs` takes a scenario: `water`, `splash`, `splash-fpv`, `tree`,
`brush`, `ground`, `wall`, `wall-hard` or `sounds`.

## For the lab: the same aircraft for every pilot

Pilots can build their own drone, which mixes equipment into any comparison
of pilots. Three things keep the data usable:

- Every recording says exactly what was flown, and the export lists it.
- The flight school and the guided first flight always fly the reference
  drone, whatever is on the bench.
- **The study link.** Give recruited pilots the game's address with
  `?study=stock` on the end, for example
  `https://richik-p.github.io/drone-fpv-game/?study=stock`. Opening it once
  pins that browser: operations and free flight are flown on the stock
  five-inch, the workshop is closed, and each recording is marked (`study` in
  the export's index). `?study=off` undoes it. It is a setting in the
  pilot's own browser, not a lock: it keeps honest pilots on one aircraft and
  tells you who was asked to be.

**One more script for an existing database:** `supabase/pilot-exists.sql`
adds one function, so the gate can ask whether a pilot name exists without
creating it. Until it is run the game still works, but a returning pilot who
mistypes their name is told that a new pilot was created under what they
typed, instead of "no pilot by that name".

The leaderboard has two boards: any aircraft, and the stock five-inch only.
A database set up before the workshop existed needs one small script run
once in the Supabase SQL editor to get the second board and the aircraft
column: `supabase/leaderboard-builds.sql`. It replaces two views and touches
nothing else. Until then the game shows the board as before.

## Exporting the recorded flights (for the lab)

Flights of pilots who entered a pilot name are stored in the lab's Supabase
project. To turn them into a dataset, on a machine with this repository and
Node 22:

1. Put the project's **secret** key in a file named `.env.export` next to
   `package.json`:

   ```
   SUPABASE_SECRET_KEY=your-secret-key
   ```

   The file is ignored by git. The secret key can read and delete everything
   in the project; it never goes in the game, the repository or a chat.

2. Check the export works here, without touching the real database:

   ```bash
   npm run export:selftest
   ```

3. Export:

   ```bash
   npm run export
   ```

It writes `dataset/` (also ignored by git): `index.csv` with one line per
flight, `flights/<id>.npy` with one NumPy table per flight (state, goal and
action, 50 rows a second), `columns.json`, and a `README.md` that explains
every column. Options: `--pilot`, `--task`, `--kind`, `--since`, `--limit`,
`--out`, `--no-refly`, `--include-test`.

Each flight is checked by flying it again from its recorded controls. Stages
in which the task is to fly into a target are never exported.

### Rotor speeds, thrust, accelerations, angles

A recording holds the pilot's controls and, fifty times a second, where the
drone was. It does not hold rotor speeds, thrust or accelerations, and does
not need to: the simulation is deterministic, so flying a recording again
gives every quantity of the flight model at every tick, as it was. Ask for
them with:

```bash
npm run export -- --full
```

That adds `flights_full/<id>.npy` at 250 rows a second with 50 columns:
position, attitude (quaternion and roll, pitch, heading), velocity, body
rates, specific force in body axes (what an accelerometer would read, with no
noise), the four rotor speeds, the thrust of each rotor, the motor commands,
battery voltage and current, airspeed, height, mass, the goal and the sticks.
`--full-rate 1000` writes every tick of the physics. A flight gets a full
table only if, flown again, it stays within half a metre of its stored
track; strike stages are left out exactly as in the other tables.

### For training control policies: the flights in MuJoCo

```bash
npm run export -- --learn
```

adds a `learn/` folder made for someone training a policy:

- **Learning tables**, 100 rows a second (`--learn-rate 1000` for every tick),
  in the axes robotics code uses (world east-north-up, body forward-left-up),
  with the command written the way learned quadrotor policies give it: a
  **collective thrust and a turn rate about each body axis**. In rate mode
  that is the pilot's own command; on the assists it is what the assist asked
  of the inner loop on the pilot's behalf.
- **The aircraft as a file of numbers** another simulator can be set up with:
  mass, inertia, rotors, thrust and drag constants, motor lag, battery, and
  the inner loop's gains and mixer.
- **Each task as geometry**: the start, the points to fly to, the solid
  things, the ground.

`python/` holds a package that builds the aircraft in **MuJoCo** from that
file and uses the flights there. What has been measured (`npm run
learn:check`; the figures are on flights flown by a script, since the export
of pilots' flights needs the owner's key):

- **The MuJoCo aircraft is the game's aircraft.** Seventeen reference flights
  on four aircraft, up to 38 m/s, flown in both simulators from the same
  commands, end within 0.00000002 m of each other. Take the aerodynamics out
  of the model and the same flights are metres apart in two seconds.
- **Recorded commands fit only the aircraft that flew them.** Played back in
  MuJoCo they stay within a few centimetres for a second; on an aircraft 5 %
  heavier they are 19 cm out after one second and 67 cm after two.
- **A recorded path can be flown by another aircraft.** A tracking controller
  follows the recorded paths to within about 9 cm on an aircraft 20 % heavier
  with less thrust, more drag and slower motors, and writes the commands that
  aircraft needed.
- **A Gymnasium environment** flies each task with thrust and body rates as
  the action, and can start episodes in states pilots reached.

No policy has been trained on pilots' flights yet, and none of this touches a
real aircraft. `python/README.md` has the commands and the limits;
`specs/policy-training-plan.md` has the rest of the path.

### What this data is, and is not

It is simulator data. The aircraft is an estimate of a class of quadcopter,
never fitted to a real one; there is no sensor noise or delay and there are
no camera images; the action is a stick position, which on the Easy assist
means a climb rate, a tilt and a turn rate through an autopilot that exists
only in this game; and most pilots are learners. It supports the study of how
people learn, and imitation or offline reinforcement learning inside this
simulator. For a real aircraft it is a starting point at most: the simulator
would first have to be fitted to that aircraft from measured flights, and the
action mapped to what its flight controller accepts. The data sheet the
export writes says the same.

## Safety

This is a training aid, not instruction in the law or in safe operation where
you live. Check your local rules before flying a real aircraft.
