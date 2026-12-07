# Plan: the workshop — drone parts, in-game research, and performance stats

Status: **proposal. Nothing here is built.** Requested by the owner on
2026-12-07: "add different parts to the drone based on real parts made by
people, to add functionality and improve performance", as a direction of
in-game research ("all in game, nothing in real life"), and "plan the
performance stats as well".

How this plan reads the request: **research is a game mechanic** (a tree of
things to unlock by playing), with no real money and no real-time waiting.
Parts are modelled on real classes of FPV components. Section 9 covers what it
means for the lab's own study, since changing the aircraft changes the data.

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

### What the builds should come out as (hand estimates, to be replaced by measured numbers)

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
