# The workshop — drone parts, levels, and performance stats

Status: **phases 1 to 3 are built** (the bench, the workshop, levels and
unlocks), with the first functional parts of phase 4. Section 0 says what was
built and where it departs from the plan below it; the rest is the plan as it
was written, kept for its reasoning and its sources.

Requested by the owner on 2026-12-07: "add different parts to the drone based
on real parts made by people, to add functionality and improve performance",
as a direction of in-game research ("all in game, nothing in real life"), and
"plan the performance stats as well". Then, the same day: "implement the plan
and make it fun", in the manner of a shooter's loadout bench.

How this plan reads the request: **research is a game mechanic** (things to
unlock by playing), with no real money and no real-time waiting. Parts are
modelled on real classes of FPV components. Section 9 covers what it means for
the lab's own study, since changing the aircraft changes the data.

---

## 0. As built

### The loop

Fly an airframe and it earns experience. Experience raises that airframe's
level; each level opens parts for it. Parts go on at the bench, where the
drone turns in front of you with a callout on every slot, each part card says
in green what it gains and in red what it costs **against the build you have
now**, and seven bars show the build and preview the change. Five builds are
kept per airframe. "Test flight" flies it.

The owner asked for it to be fun in the way a shooter's weapon bench is. What
was taken from that genre is the mechanics: a base item that levels with use,
slots around a model, attachments with pros and cons, stat bars, saved
loadouts. The look is this game's own, and one thing is deliberately
different: there is **no cap on how many slots may be changed**. The limit
here is weight, drag and current, which is the limit a real builder has.

### Airframes (the things that level)

| Airframe | Opens | Top level | What it is |
| --- | --- | --- | --- |
| Freestyle 5″ | from the start | 12 | The reference five-inch. Every operation can be flown on it stock |
| Whoop 75 mm | from the start | 8 | The reference whoop, with an honest motor (about six minutes, not fourteen) |
| Cinewhoop 3.5″ | completing Open House | 10 | Ducted, calm, tough, short-legged; carries a camera |
| Racer 5″ | Freestyle 5″ at level 5 | 10 | Light, fast, hot, fragile; no payload or avionics mounts |
| Long-range 7″ | completing Eyes On | 10 | Slow to answer, long in the air |

### Slots and parts

Nine slots: motors, props, battery, arms, protection, video link, aerials,
avionics, payload. 65 parts in the catalogue, 135 places in the airframes'
pools (a part can fit several airframes and open at a different level on
each). Every level of every airframe opens something. Six finishes (colour
only) open by level too. A slot with only one part that fits an airframe (a
whoop's ducts, a racer's empty payload mount) is shown as fixed.

What the functional parts do in flight:

| Part | In flight | Cost |
| --- | --- | --- |
| Prop guards, skids, thick or thin arms | The closing speed that breaks the airframe on an obstacle, on the ground and through foliage | Weight, drag |
| GPS | On the Easy assist: letting go of the stick brakes to a stop and holds the spot, wind included; and a drone that loses its picture to a jammer is not lost but flies itself back toward the pad until the picture holds again, once per drone. It keeps low and rises only over what is in its way, so it can still be seen by a sentry and shot: in Blackout, whose jammer a sentry watches, that is what happened in the browser run | 13 g, a little current |
| Flow sensor and rangefinder | On the Easy assist: position hold within 8 m of the surface below (floor, roof or ground), height hold keeps its distance from roofs and floors as from the ground, and the motors stop when the stick is held down after a landing. Blind high up; does not find its way home | 6 g; takes the slot a GPS would |
| Action camera (stripped, full size) | Targets can be marked from 25 % or 60 % further away | 38 g or 126 g, drag |
| Cargo hook | A delivery counts from a hover below 3 m and 1.2 m/s over the circle, instead of a landing. Supplies only | 24 g |
| Video transmitter | Picture range by the square root of power; digital links hold a clean picture to the edge and then lose it quickly, and are later | Weight, current, delay |
| Aerials | An omni adds range all round; a patch at the pilot's station adds a lot ahead of the pad and takes some away behind it | 8 g, or the direction |

A stronger link also holds its picture a little closer to one of the game's
jammers (never below 72 % of the radius the mission is written with). That is
a rule of this game, not a model of anything.

### Experience

- Operation: 25 for an attempt; completed, 60 plus 40 a star plus a twentieth
  of the score (at most 200). The guided first flight: 100, which is level 2.
- Lesson: 10, 30, 50 or 80 by medal, to the reference airframe it is flown on.
- Free flight: 1 for every 4 seconds in the air, at most 60 a flight.

One two-star pass of the campaign takes the five-inch to level 9 or 10 of 12.
Nothing is bought, nothing waits on a clock, nothing is random.

### Measured, not estimated (replaces the table in section 5)

From `bench()` on the builds in the catalogue; `tests/parts.test.ts` flies
them in the simulation and checks the bench against the flight.

| Build | Weight | T:W (sag included) | Hover throttle | Hover time | Top speed | Roll snap | Survives | Picture | Character |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Freestyle 5″ · stock | 680 g | 6.7 | 29 % | 10.4 min | 139 km/h | 35 ms | 2.6 m/s | 320 m | Hot |
| Freestyle 5″ · Trainer (4S, low pitch, skids) | 650 g | 4.2 | 43 % | 8.8 min | 97 km/h | 45 ms | 3.0 m/s | 320 m | Calm |
| Freestyle 5″ · Close quarters (guards, thick arms) | 756 g | 5.9 | 32 % | 9.4 min | 125 km/h | 40 ms | 4.6 m/s | 320 m | Lively |
| Freestyle 5″ · Hot rod | 623 g | 7.4 | 26 % | 9.6 min | 147 km/h | 36 ms | 2.1 m/s | 320 m | Hot |
| Whoop 75 mm · stock | 32 g | 3.1 | 48 % | 6.3 min | 37 km/h | 34 ms | 2.6 m/s | 128 m | Calm |
| Cinewhoop 3.5″ · stock | 516 g | 3.8 | 45 % | 7.1 min | 88 km/h | 31 ms | 4.6 m/s | 320 m | Calm |
| Cinewhoop 3.5″ · Camera ship (full camera) | 659 g | 3.3 | 46 % | 4.7 min | 89 km/h | 31 ms | 4.6 m/s | 447 m | Calm |
| Racer 5″ · stock | 542 g | 8.5 | 24 % | 11.5 min | 153 km/h | 34 ms | 2.1 m/s | 320 m | Very hot |
| Long-range 7″ · stock (6S 2200 LiPo) | 891 g | 6.1 | 35 % | 18.7 min | 112 km/h | 65 ms | 2.4 m/s | 320 m | Lively |
| Long-range 7″ · Far side (Li-ion 4000) | 1003 g | 3.7 | 37 % | 28.7 min | 99 km/h | 79 ms | 2.4 m/s | 566 m | Lively |

Two things read differently from the plan's hand estimates. **Thrust to
weight includes the pack's sag**, because that is what the simulation gives a
pilot who holds full throttle: the stock five-inch is 9.3 to 1 on paper and
6.7 to 1 in the air. And the two figures the plan checked against the real
world came out where it said: a ducted camera ship with its camera at 3.3 to 1
for 4.7 minutes (plan: 3.7, 4.7), long-range cells for 29 minutes (source S5:
"up to 30").

### How the stock builds stay honest

`buildQuad` is fitted so that the stock five-inch **is** the reference
aircraft, number for number, and a test says so. The flight school does not
use builds at all. The workshop's whoop flies like the reference whoop but has
a motor that wastes what a whoop motor wastes and a modern cell; the reference
whoop in `params.ts` is untouched, so flights recorded on it re-fly as they
were.

Three things changed in the simulation itself, none of which moves either
reference aircraft by a bit: an aircraft may say how tough it is and how
efficient its motors are (left out, the old constants apply), and the
controller brings its bandwidth down for an aircraft whose motors are slower
than a loop can usefully outrun (found by flying the seven-inch: with
five-inch gains it climbed away on its own).

### Recording and the study

- A flight on a build carries, in its recording, the parts, the catalogue
  version **and the flight model's numbers the build came to**. Re-flying and
  the export use those numbers, so a recording stays exact when the catalogue
  changes; a test changes the catalogue and re-flies.
- No new database column: the existing `quad` column holds a reference
  aircraft's key or a build's code (`freestyle5-3fa91c`; the same code is the
  same parts). Nothing for the owner to run.
- The export's index gains `airframe`, `parts`, `mass_kg`, `thrust_to_weight`
  and `video_delay_ms`, and the data sheet says that dynamics differ between
  flights.
- **The study link** (`?study=stock`, kept in the pilot's browser, undone by
  `?study=off`): operations and free flight on the stock five-inch, the
  workshop closed, every recording marked. It is a setting, not a lock.
- **The leaderboard** names the aircraft and has a second board for the stock
  five-inch only. The live database needs `supabase/leaderboard-builds.sql`
  run once for both; until then the game shows the board as before.
- **A GPS return is the drone's flying, not the pilot's.** The sticks the
  drone gives itself are recorded (so the flight still re-flies exactly),
  the stretch is marked in the recording, and the export leaves those rows
  out (`rows_dropped_autopilot`).
- **Supplies have weight.** A delivery operation's drone carries what is
  still to be delivered (120 g a drop unless the operation says otherwise) and
  gets lighter at each drop. The flight controller is not told; it finds the
  aircraft heavier. The load is an event in the recording, so a loaded flight
  re-flies exactly, and a column of the exported table (`load`). The briefing
  says what is carried and warns when a build is short of thrust for it.
- **Not built:** the mode in which the game assigns builds to pilots, for the
  varied-aircraft question of section 9.

### Not built from the plan

Strobe;
briefings that suggest a build; the feats tree (replaced by levels at the
owner's request); balance from what pilots actually fly (phase 5: needs
pilots). The catalogue's part figures are still estimates of typical parts.

### Decisions of section 12, as taken

The owner said "implement the plan", so the proposed defaults stand, with the
one change they asked for: names are specifications, not makers' products;
recruited pilots are free to build and every flight is recorded with its
build; one leaderboard, unchanged for now; unlocks come from flying, by
airframe level (not the points tree); the whole catalogue was built at once.

---

## 1. Why this, and what else would improve the game

The owner's first complaint after playing was that the throttle was too
sensitive. Real pilots meet the same thing and fix part of it in the build:

> "A higher thrust-to-weight ratio gives a quadcopter greater agility and
> acceleration but can make it more challenging to control precisely,
> especially for beginners. Even the slightest throttle touch can 'shoot the
> quad into orbit like a rocket'." — Oscar Liang, motors guide [S1]

The stock quad here is about 9:1. The same guide says racers run 10:1 to 14:1,
freestyle wants at least 5:1, and a camera rig 3:1 to 4:1 [S1]. So a parts
system is not decoration: it is the real answer to "this drone is too hot for
me", it gives the campaign something to progress toward besides stars, and it
teaches trade-offs that are true of real quads.

Other things that would improve the game, in the order I would do them after
this (none is part of this plan):

1. Someone flying it by hand and the balance pass that follows (still not done).
2. A real gamepad and a real radio plugged in.
3. Replaying older flights, and ghosts of leaderboard flights (telemetry phase 2).
4. A pass on how trees are drawn.

---

## 2. Rules of the design

1. **A part changes the physics, and the stats are measured from the physics.**
   No part says "+10 % speed". A motor has a KV, a size and a mass; a prop has
   a diameter, a pitch and a blade count; the simulation works out the rest.
   The numbers a player sees are the result of flying the build on a test
   card, the same way the test suite already measures hover throttle, top
   speed and endurance.
2. **Every gain costs something.** A bigger pack flies longer and climbs
   worse. Prop guards survive walls and cost flight time. This falls out of
   rule 1 if the parts are honest.
3. **Real classes, stated provenance.** Each part is a class of real component
   with typical real numbers, and the plan says where each number comes from
   or that it is an estimate, as `params.ts` already does.
4. **In-game only.** Unlocks are earned by flying. No money, no timers, no
   randomness.
5. **The flight school stays on reference aircraft**, so its medals mean the
   same for everyone and its lessons stay calibrated.
6. **Every flight records its build**, so recordings still re-fly exactly and
   the dataset knows what was flown.
7. **The content limits in `requirements.md` apply to parts.** No weapons, no
   munitions, no real electronic-warfare figures. Functional parts are
   sensors, video and radio gear, a cargo hook for the supply missions, lights.

---

## 3. The parts

Seven slots. For each: what it is on a real quad, what real builders trade off,
and which numbers of the flight model (`QuadParams` in `src/sim/params.ts`) it
sets.

| Slot | Real-world trade-off | Sets in the model |
| --- | --- | --- |
| **Frame** | Race frames are light with little drag but "less durable"; freestyle frames are "way more durable and versatile" [S3]. Arms further out mean more inertia: the quad "feel[s] more sluggish and less responsive" [S3]. Ducted cinewhoops are safer near things, with "shorter flight times due to the extra drag and weight of the propeller guards" [S6] | mass, motor positions (so inertia and torque arm), drag areas, largest prop, contact points, crash thresholds |
| **Motors** | KV by voltage: "1600-2100KV is for 6S, while 2300-2800KV is for 4S"; higher KV is "more aggressive and power-hungry", lower "conservative and efficient". A larger stator gives more torque "at the expense of drawing more current" and is "heavier and less responsive" [S1] | top rotor speed under load, thrust ceiling, current, spin-up and spin-down times, mass at the arm ends |
| **Props** | Diameter, pitch and blade count: more blade and pitch is more thrust and more current; light props spin up faster | thrust and torque per rotor speed, rotor inertia, the airspeed at which thrust runs out, mass |
| **Battery** | "Finding the right balance between capacity, weight and flight performance." A weak pack "suffer[s] from severe voltage sag when you punch the throttle". Li-ion: "greater energy capacity for their weight but generally can't deliver as much current" [S2] | cells (voltage), capacity, resistance (sag), mass and where it sits |
| **Avionics** | What the flight controller can do depends on its sensors. Betaflight 2025.12 added "Altitude Hold, Position Hold, Collision Detection, and an auto-disarm function that triggers on landing impact" [S7]; GPS Rescue is "a must-have for long-range FPV flying" [S5] | which assists and automatic behaviours are available; a little mass and current |
| **Video link** | Power buys range slowly: "it takes four times the power to double the range" [S4]. Analog and HDZero run "around 10-20ms end-to-end latency", DJI and Walksnail "20-45ms" [S8], with a clearer picture | picture range and how it breaks up, video delay, mass, current |
| **Utility** | A buzzer and GPS coordinates to find a downed quad [S5]; an action camera is dead weight that makes the footage | cargo hook, lights, buzzer; mass |

### First catalogue (about 30 parts)

Named by their specification, not by a maker (section 12, decision 1).

- **Frames:** Freestyle 5" (stock) · Race 5" (lighter, less drag, breaks at
  lower impact speeds) · Cinewhoop 3.5" with ducts (survives harder knocks on
  obstacles; more drag, less efficient) · Long-range 7" · Whoop 75 mm (stock).
- **Motors:** 2207 at 1750, 1950 (stock) and 2050 KV · 2806.5 1300 KV for 7" ·
  2006 2150 KV for 3.5" · 1404 3800 KV for light 4" · 0802 for the whoop.
- **Props:** 5.1" three-blade (stock) · 5" two-blade light · 5.1" three-blade
  high pitch · 7" two-blade · 3.5" three-blade · 4" two-blade · 40 mm whoop.
- **Batteries:** 6S 1100 · 6S 1300 (stock) · 6S 2200 · 4S 1500 · 6S Li-ion
  4000 · 4S Li-ion 3000 · 1S 450 (whoop).
- **Avionics:** barometer (stock: it is what the Easy assist's height hold
  stands for) · GPS (position hold; return to the pad when the link is lost,
  instead of losing the drone, once per drone) · rangefinder (holds a height
  above whatever is below, roofs included; motors off by themselves on
  touchdown).
- **Video link:** 25 mW, 400 mW and 1 W transmitters · low-latency link or
  clear-picture link · a directional aerial at the pilot's position (more
  range inside a cone, less outside it).
- **Utility:** cargo hook (supplies can be set down from a low hover instead
  of a landing) · strobe (the drone is easier to see from the ground and in
  third person at dusk) · action camera (weight only; it is what the replay
  "films" with).

Compatibility is checked, with a plain reason when a build is refused: the
prop must fit the frame; the motor must suit the cell count ("you can't simply
use a 6S battery on a drone designed for 4S" [S2]); the total current must be
within what the pack can give.

---

## 4. From parts to physics

A pure function, `buildQuad(loadout) -> QuadParams`, in `src/sim`, with tests.
Nothing else in the simulation changes.

- **Mass** is the sum of the parts plus an allowance for wires and screws.
- **Inertia** from where the mass is: motors and props at the arm ends, pack
  and electronics as boxes on the centre plates.
- **Propulsion** as a brushed-equivalent motor driving a propeller:
  - torque constant from KV; an effective resistance that scales with
    1/KV² and with 1/stator volume (the same stator wound for fewer turns has
    less resistance; a bigger stator has more copper);
  - the prop's thrust and torque go with the square of its speed, with
    coefficients set by diameter, pitch and blades;
  - top speed under load is where motor torque equals prop torque; thrust,
    current and the spin-up time constant follow from that point.
- **Battery:** voltage from cells, sag from resistance (already modelled),
  mass from capacity and chemistry.
- **Drag and toughness** from the frame class and what is bolted to it.
- **Video link:** range scales with the square root of transmit power [S4];
  delay is a property of the link type [S8]. These feed the link model the
  game already has. They are game rules for how far a clear picture reaches,
  not a radio simulation.

### Hand check (done for this plan)

Fitting that propulsion model to the stock quad's present numbers and then
asking it for the stock quad back:

| | Model | Game today |
| --- | --- | --- |
| Thrust to weight | 9.5 | 9.3 |
| Hover throttle | 28 % | 29 % |
| Hover time | 9.6 min | 10.3 min (test) |
| Motor time constant near hover | 36 ms | 30 ms |
| Current per motor at full throttle | 44 A | 38 A (limit) |

Close enough to build on; the fit has to be tightened in phase 1 until the
stock loadout reproduces today's aircraft within the tolerances of the
existing tests, because every lesson is calibrated on it.

---

## 5. Performance stats

### The spec sheet (raw numbers)

Each is measured by flying the build through a fixed test card in the
simulation, headless, when the build changes.

| Stat | Unit | How it is measured |
| --- | --- | --- |
| All-up weight | g | sum of parts |
| Thrust to weight | ratio | full throttle on a fresh pack, half a second in (so sag counts) |
| Hover throttle | % | throttle that holds height |
| **Throttle sensitivity** | g per 10 % of stick | change in vertical acceleration for a small throttle change at the hover. The number behind "too twitchy" |
| Hover time | min | to 3.5 V a cell |
| Range | km | distance at the most economical cruise, out and back |
| Top speed | km/h | level flight, the method the test suite uses now |
| Climb | s | hover to 30 m higher |
| Roll response | ms | rest to 500 deg/s |
| Motor response | ms | spin-up and spin-down time constants |
| Stopping distance | m | from 80 km/h to a hover |
| Toughness | m/s | hardest hit on an obstacle that does not break it |
| Picture range | m | distance at which the picture starts to break up, clear line of sight |
| Video delay | ms | camera to goggles |
| Spare lift | g | load it can carry and still have twice its weight in thrust ("at least double", [S1]) |

### Six bars (what the workshop shows at a glance)

Speed · Punch (thrust to weight and climb) · Agility (roll and motor response)
· Endurance (hover time and range) · Toughness · Link. Each from 0 to 100
against **fixed anchors** (for example Speed: 60 km/h is 0, 200 km/h is 100),
so a bar does not move when a new part is added to the catalogue. Changing a
part shows the before and after on every bar and every row of the sheet.

Beside the bars, one line in plain words for a beginner: **"Calm", "Lively" or
"Hot"**, from throttle sensitivity and thrust to weight.

### What the builds should come out as (hand estimates; the measured table is in section 0)

| Build | Weight | T:W | Hover throttle | Hover time | Character |
| --- | --- | --- | --- | --- | --- |
| Stock freestyle 5", 6S 1300 | 665 g | 9.5 | 28 % | 9.6 min | Hot |
| Trainer 5": 1750 KV, light two-blade | 660 g | 7.1 | 34 % | 9.8 min | Lively; a 4S pack brings it near 5 |
| Racer 5": light frame, 2050 KV, 6S 1100 | 540 g | 12.3 | 24 % | 9.9 min | Very hot, fragile |
| Endurance 5": 6S 2200 | 800 g | 6.7 | 35 % | 12.7 min | Heavy, steady |
| Long range 7": 6S Li-ion 4000 | 1030 g | 6.2 | 37 % | 24 min | Slow to respond, flies far |
| Cinewhoop 3.5" ducted, with action camera | 685 g | 3.7 | 49 % | 4.7 min | Calm, tough, short-legged |
| Micro long range 4": 4S Li-ion 3000 | 355 g | 8.2 | 31 % | 29 min | Light, far, fragile |

The last line agrees with a real-world figure: small long-range quads on
Li-ion "can offer flight times up to 30 minutes" [S5].

---

## 6. In-game research

> Superseded by section 0: unlocks are by airframe level. Kept for the record.

**Research points** are earned once for each star of each operation and each
medal of each lesson. Flying the same thing again for the same result earns
nothing, so there is no grind; flying it better does.

- Operation star: 20 points (10 operations and the tutorial: 660 in all).
- Lesson medal: 5 for bronze, 10 for silver, 15 for gold (22 lessons: 330).
- The whole tree costs about 800, so finishing everything unlocks everything,
  and until then the player chooses.

Six branches: Propulsion, Power, Airframe, Avionics, Video link, Utility. A
node is one part (or a small set). Most cost points; some also need a **feat**,
so that the unlock follows what was just learnt:

| Unlock | Needs |
| --- | --- |
| Trainer motors and light props | nothing: open from the start, next to the stock parts |
| 6S 2200 pack | the battery-management lesson |
| Li-ion packs | Courier completed |
| Cinewhoop frame and its motors and props | Open House completed (the first operation through buildings) |
| Race frame, 2050 KV motors, high-pitch props | a gold in a gates lesson |
| 7" frame, motors and props | First Light and Eyes On at two stars |
| GPS | Long Reach completed |
| Rangefinder | Stock Take completed (it ends with a landing between the legs of a tower) |
| 400 mW and 1 W transmitters, directional aerial | Blackout completed (its jammer is where the link first matters) |
| Cargo hook | Courier at two stars |

Presets ("blueprints") for people who do not want to choose parts: Stock,
Trainer, Racer, Endurance, Long range, Cinewhoop. A preset is offered as soon
as all its parts are unlocked.

**Missions gain from it.** The briefing can suggest a build ("a long way out:
endurance matters"; "all indoors: guards help"). Supplies in the delivery
missions get a mass, so a heavier-lift build is worth having, and the cargo
hook changes how a delivery is flown.

---

## 7. What has to change in the game

| Area | Change |
| --- | --- |
| Simulation | `buildQuad`, the catalogue, compatibility rules, the test card. `QuadParams` itself stays as it is |
| Flight school | Fixed reference builds per lesson, as now |
| Operations and free flight | Fly the chosen build; the briefing shows it and its six bars |
| Screens | **Workshop** (slots, part cards, bars, spec sheet, compare, "test flight") and **Research** (the tree, points, what each node needs) |
| The drone on screen | Frame shape, prop size and blade count, pack size, ducts, aerials: the model is already built from code |
| Sound | Motor pitch and loudness follow the motor and prop |
| Recording | The run's header carries the part ids, the catalogue version and **the derived `QuadParams` themselves**, and re-flying uses those numbers. So a recording still re-flies exactly after the catalogue changes |
| Database | One more column on `runs` (the build), so one more small SQL script for the owner to run |
| Leaderboard | Shows the build; a "stock only" view so equipment and skill can be told apart |
| Export | The index gains the build and its main numbers; the data sheet says that dynamics differ between builds |

### Tests that keep it honest

- The stock loadout gives today's aircraft, within the tolerances of the
  existing flight tests; all 22 lessons still pass with the scripted pilot.
- No part beats another in the same slot on every bar (no strictly better part).
- Each preset is best on at least one bar.
- Sanity of trade-offs: a bigger pack always flies longer and climbs worse; a
  higher KV on the same prop always draws more current.
- Every operation can be completed on the stock build.
- A recording made on any build re-flies exactly.

---

## 8. Content limits, applied

- Nothing that is or carries a weapon. The cargo hook carries supplies for the
  delivery missions and nothing else.
- Link parts change the game's own rule for how far a clear picture reaches.
  They carry no real jamming or anti-jamming figures, and no part makes a
  drone immune to the game's jammers.
- The strike missions are unchanged by this plan, and stay out of the export.

---

## 9. What it means for the lab's study

- **A confound.** If pilots can change the aircraft, a learning curve mixes
  skill with equipment. Three ways to handle it, not exclusive: record the
  build with every flight (rule 6, always on); keep the flight school on
  reference aircraft (rule 5); and a **study setting** that pins a pilot name
  to the stock builds everywhere.
- **An opportunity, all in game.** The build becomes a controlled variable.
  The cleanest question it opens: does practising on *varied* aircraft make a
  pilot who copes better with an aircraft they have never flown, compared
  with the same amount of practice on one? Pilots are assigned builds by the
  game; the test is a build none of them has seen. The same data asks it of a
  learned pilot: does a model trained on flights across builds fly an unseen
  build better than one trained on a single build? Nothing leaves the
  simulator. This needs the assignment of builds to be the game's and not the
  player's, so it is a mode for recruited pilots, separate from the open game.

---

## 10. Phases

| Phase | What | Done when |
| --- | --- | --- |
| 1. Bench | Catalogue, `buildQuad`, compatibility, the test card and the stats; a read-only spec sheet for the two existing quads | The tests of section 7; the table of section 5 reproduced from measured numbers |
| 2. Workshop | Choose parts for operations and free flight (everything unlocked at first, to try it); the drone's looks and sound follow; builds saved; build recorded, stored and exported | A flight on a non-stock build re-flies exactly from its recording; the leaderboard shows builds |
| 3. Research | Points, the tree, feats, presets; briefings suggest builds; supplies have mass | A new player starts with stock and trainer parts and can see what each node needs |
| 4. Avionics and link | GPS hold and return, rangefinder, transmitter and aerial parts, link types, cargo hook | Each has a test and is seen in a browser run |
| 5. Balance | Adjust from what pilots actually build and fly (the database will say) | Every preset is somebody's best choice for something |

Phase 1 changes nothing a player can see and can be judged entirely by tests.

---

## 11. Risks

- **Scope.** Thirty parts across seven slots is a lot of numbers. Phase 1 can
  start with the five-inch parts only.
- **Wrong numbers.** The catalogue's figures are estimates of typical parts
  until checked against published thrust-stand data, which this session could
  not reach. The tests check behaviour (does a 7" long-range build fly about
  as long as real ones do), not the inputs.
- **Balance.** A build that is best at everything would empty the system. The
  dominance tests in section 7 exist to catch it.
- **The study.** Section 9: decide before recruited pilots can change parts.
- **Leaderboard fairness.** Open builds change what a score means; hence the
  stock-only view.

---

## 12. Decisions for the owner

1. **Names.** Specification names ("2207 · 1950 KV", "Freestyle 5") as
   proposed, or real makers' product names? Real names and logos would need
   the makers' permission; specifications do not.
2. **Recruited pilots.** Pinned to stock builds, free to build (recorded), or
   assigned builds by the game (section 9)?
3. **Leaderboard.** One board that shows the build, with a stock-only view
   (proposed), or separate boards?
4. **Earning.** Points from stars and medals, with feats, no money and no
   timers (proposed)?
5. **Where to start.** Phase 1 and 2 with the five-inch parts first (proposed),
   or the whole catalogue at once?

---

## 13. Sources

Read for this plan on 2026-12-07; quotations are from these pages.

- [S1] Oscar Liang, "How to Choose FPV Drone Motors", oscarliang.com/motors/
- [S2] Oscar Liang, "How to Use LiPo Batteries for FPV Drones", oscarliang.com/lipo-battery-guide/
- [S3] Oscar Liang, "What to Consider in FPV Drone Frames", oscarliang.com/fpv-drone-frames/
- [S4] Oscar Liang, "Choosing the Best VTX", oscarliang.com/video-transmitter/
- [S5] Oscar Liang, "A Guide to Long Range FPV Drone Flying", oscarliang.com/long-range-fpv/
- [S6] Oscar Liang, "Best Cinewhoops", oscarliang.com/cinewhoop/
- [S7] Betaflight 2025.12 release notes, betaflight.com/docs/wiki/release/Betaflight-2025-12-Release-Notes
- [S8] Oscar Liang, "Which FPV System Should You Buy", oscarliang.com/fpv-system/

One practitioner's site and the firmware's own notes: good for how real
builders think about the trade-offs, not a substitute for measured data.

**Not from a source:** the part masses, the propeller coefficients, the
scaling of motor resistance with KV and stator size, the anchors of the bars,
and every figure in the table of section 5. They are estimates and a hand
calculation, labelled as such, to be replaced in phase 1.
