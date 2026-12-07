# Sticktime FPV

An FPV drone game that runs in a browser, with a flight school inside it.

**Play it: https://richik-p.github.io/drone-fpv-game/**

- **Operations:** a campaign of seven missions through a war-torn valley. Scout
  a road block, find things hidden in a ruined village, run supplies past a
  sentry post, fly a timed line through doorways and an archway, knock out
  jammers and fuel trucks, stop a convoy. Limited drones, a score, stars and
  ranks.
- **Flight school:** 22 lessons that teach real FPV flying in acro (rate) mode,
  with Betaflight's rate curves on a flight model stepped at 1 kHz, ideally
  with your own radio plugged in over USB. You pass by flying well, not by
  logging hours.

Both use the same flight model. The campaign is fiction: no real conflict is
shown, nobody is modelled, and the things to find and hit are vehicles, stores
and aerials.

No install for players, no account, no downloads at run time: every texture,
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

**Use a real radio if you have one.** That is the point of a trainer: your
thumbs learn the gimbals you will fly with.

1. Plug the radio in by USB and choose joystick mode when it asks (on EdgeTX:
   "USB Joystick (HID)").
2. Move a stick or press a button. Browsers only show a controller after it
   has been used.
3. Open **Controller setup** and follow the prompts. You move one stick at a
   time; nothing has to be typed, and the axis order of your radio does not
   matter. You can assign an arm switch.

A gamepad works for a first try. Its throttle stick springs back to the
middle, so throttle is "centre-up": centre is zero, fully up is full.

The keyboard is only good for a look around.

| Key | Does |
| --- | --- |
| W / S | Throttle up / down (it stays where you leave it) |
| A / D | Yaw left / right |
| Arrow keys | Pitch and roll |
| Shift | Full stick instead of partial |
| X | Throttle to zero |
| Enter | Arm / disarm |
| R | Reset to the pad (restarts a lesson) |
| C | View: first person (FPV), third person, from the ground |
| Esc or P | Pause |
| F | Full screen |

Arming follows Betaflight's rules: the throttle must be at the bottom and the
quad level, and an arm switch that is already on must be switched off first.

**Third person.** Press C in flight, or pick **View** in Settings, in Free
flight or on a mission briefing, to fly from behind the drone and see it. The
ring on screen shows where the drone's own camera points; that is what marks a
target. The choice is remembered. First person is what a real FPV pilot sees,
so use it when you are practising for a real quad.

![Third person: the drone seen from behind, with the aim ring](docs/third-person.png)

## What is in it

- **Operations:** seven missions, each with a briefing, a map drawn from the
  game's own data, and an after-action score sheet. Tasks are flying a route,
  marking targets by holding the camera on them, destroying targets by flying
  into them (which uses up the drone), landing supplies in a circle, and
  getting home. Sentry posts shoot down a drone they can see for long enough,
  so buildings, trees and low flying matter; jammers eat the video link. You
  choose the flight assist: self-levelling, acro with a tilt limit, or full
  acro, with a higher score multiplier the less help you take.
- **The valley:** open fields, forest, a lake, a road, a ruined village whose
  buildings can be flown through, a road block, wrecked cars, trucks, buses
  and armour, power lines to avoid, craters and smoke.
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
  75 mm whoop), wind and battery on or off, starting at the field, the
  village, the road or the road block.
- **Settings to match your quad:** rates (paste the output of `diff` from the
  Betaflight CLI to import them), throttle limit, camera tilt, field of view,
  lens curve, and an optional video-link delay.
- **Ghosts:** your best run of each lesson is saved and flown alongside you.
- **Before your first real pack:** a checklist for the things a simulator
  cannot teach.

Progress and settings are kept in the browser's local storage on your device.

## What is and is not verified

Checked here:

- 245 automated tests (`npm test`): rate curves, step response, hover point,
  top speed, battery endurance, prop wash, ground effect, wind, crash rules,
  frame-rate independence, stick directions, controller mapping, rates import,
  every scoring metric, gate logic, trick detection, progress, a scripted
  pilot that flies all 22 lessons, the mission engine, and the campaign
  against the real map (every target and marker stands clear, every target
  can be seen or reached, a quad fits through every tunnel).
- Browser runs in headless Chromium with software rendering: the whole lesson
  flow, controller setup and a flight with a simulated radio, keyboard flight,
  and the campaign (operation 1 completed by placing the quad at each task; a
  strike and a sentry shoot-down in operation 5). See `tools/`.

Not checked:

- **Nobody has played the campaign by hand.** Par times, star thresholds and
  the strength of sentries and jammers are first guesses. Operations 2 to 7
  have not been completed end to end, though tests show each task is possible.
- **No real radio or gamepad has been plugged in.** The mapping logic is
  tested against simulated devices only.
- **Frame rate on real graphics hardware has not been measured.** The default
  quality is medium, and it steps down by itself if the frame rate stays under
  50 fps. Aim for 60 fps or more; a low frame rate teaches the wrong timing.
- **The sound has not been listened to.**
- **The airframe numbers are estimates**, not measurements of a particular
  quad (mass, inertia, thrust, drag). What is taken from Betaflight's
  documentation or source, and what is estimated, is listed in
  `specs/design.md` under "Where the numbers come from".
- Nobody has measured whether skills learned here transfer to a real quad. No
  controlled study has done that for any acro FPV simulator; see the report.

## Where things are

| Path | What |
| --- | --- |
| `specs/requirements.md` | What the game must do, with acceptance checks |
| `specs/design.md` | Architecture, flight model, decisions and their reasons |
| `specs/tasks.md` | Task list with status and a log |
| `reports/` | Research report on FPV training simulator design |
| `research_notes/` | The notes behind the report, with what could be verified |
| `src/sim/` | Flight model: rates, controller, motors, aerodynamics, battery, contacts; the map and its war-zone generator |
| `src/game/` | Campaign: mission engine, the seven operations, ranks, settings |
| `src/training/` | Lessons, session logic, metrics, tricks, ghosts, progress |
| `src/input/` | Gamepad API, mapping wizard, keyboard |
| `src/render/` | three.js scene: terrain, trees, grass, sky, FPV lens |
| `src/audio/` | Motor sound from rotor speeds |
| `src/ui/` | Menus, HUD and OSD |
| `src/main.ts` | Frame loop and screen flow |
| `tests/` | Unit and end-to-end tests |
| `tools/` | Browser checks and build helpers |

`src/sim/` and `src/training/` never touch the renderer or the DOM, which is
why whole lessons can be flown in tests without a browser.

## Browser checks

These need the dev server running and Playwright with Chromium available.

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
node tools/campaign-test.cjs shots
```

Each writes screenshots to the folder you name and prints what it saw. Set
`BASE_URL` to test another address, for example a `vite preview` of the build.

## Safety

This is a training aid, not instruction in the law or in safe operation where
you live. Check your local rules before flying a real aircraft.
