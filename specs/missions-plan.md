# Plan: operations that play like a full game

Status: **steps 1 to 3 are built (the radio and its cast, the plan screen,
the scenes); steps 4 to 7 are plan.** Section 0 says what was built and where
it departs from the plan below it.

Asked by the owner on 2026-12-12: "make the missions more realistic with a
plan, cut scene, npcs like a real game, plan this out and tell me how we can
do that."

How this plan reads "realistic": **the way a finished game stages a mission**,
with people talking to you, a choice to make before launch, camera work, a
world that moves, and things that go differently from the briefing. It does
not mean real tactics. The content limits in `requirements.md` stay as they
are, with one change put to the owner in section 8.

## 0. As built (2026-12-12)

| Step | State |
| --- | --- |
| 1. Radio and characters | **Built.** Four call signs, about 70 general lines and each operation's own; briefings spoken, with the map ringing what a line is about; a strip in flight; the last word on the debrief |
| 2. The plan screen | **Built.** Pad, route, height, a call home; what the route costs; a small map in flight; plan against flown; the plan in the recording |
| 3. The director | **Built.** Launch scene, the lost drone from outside, ending scene over the recording |
| 4. Scripts on the operations there are | Not started |
| 5. Things that move; four new kinds of stage; three operations | Not started |
| 6. Interceptor and the rest; acts and a campaign map | Not started. (Each operation has its act, shown on its title card) |
| 7. People on the ground; recorded voices | Waiting on the owner |

Where it departs from the plan below:

- **The lost drone is watched, not replayed.** The plan said the last three
  seconds again from outside. What is built is a camera on the wreck as it
  falls, live, while the next drone is put down. Simpler, and nothing is
  shown twice.
- **No window in the corner during flight** (3.3). It belongs with step 4:
  until something happens far away, there is nothing to show in it.
- **The briefing does not advance by itself.** All the lines are there at
  once; pointing at one rings the map.
- **Nothing on the map is uncertain yet** (3.2). That needs operations to
  remember what was scouted, which is step 6.
- **The pilot cannot choose the order of things to mark.** The suggested route
  takes them nearest first, and the pilot can redraw it.
- **Six operations offer a second pad**, not all of them: the timed run, the
  convoy and the first flight start where they start.
- **One line on the debrief**, the last word, not one from each of the cast.
- **A scene's lens is its own.** Not in the plan because it was not foreseen:
  through the flight's wide lens the drone was a speck.

Found on the way and left for the owner: Blackout and Inside Job launch
inside a sentry post's view (see the log in `tasks.md`).

## 1. What an operation is today, and what it lacks

Today an operation is a page of briefing text, a map, and one to three stages
out of five kinds (fly a route, mark, strike, deliver, return), with sentry
posts and jammers as the threats. Eleven of them exist. They work, and the
flying in them is good.

What a finished game has that these do not:

| Missing | What it costs the player |
| --- | --- |
| Nobody speaks | No sense of a team, no warning, no praise, no joke |
| No choice before launch | The briefing is read once and skipped ever after |
| No camera work | The operation starts and ends on a menu |
| Almost nothing moves | One convoy in eleven operations |
| Nothing unexpected happens | A second attempt is the same as the first |
| Operations do not connect | What you found in one does not matter in the next |

## 2. One operation, after this plan

```
Title card          "Act 2 · Courier"                               3 s
Briefing            Ops talks you through it over the map; the map
                    lights up what each line mentions
Plan                You pick the launch point, draw the route, choose
                    the aircraft; the screen says what the route costs
Launch scene        The camera flies your route, then finds your drone
                    on the pad; props spin; goggles down             10 s
Flight              Radio calls as things happen. Halfway, something
                    changes: the party has moved, a jammer comes on
Ending scene        Your two best moments again, from outside        12 s
Debrief             The route you drew against the one you flew;
                    a line from each character; stars
Campaign map        What you marked is now on the map for next time
```

Every part can be skipped with a key, and a setting turns scenes to "short"
or "off". The quad flies exactly as it does now.

## 3. The parts, and how each is built

Sizes: **small** is about one working session, **medium** two or three,
**large** more, or needs play-testing by hand to get right.

### 3.1 Radio and characters (small to medium) — the most change for the least work

A cast of four, known by call sign only. The names are placeholders for the
owner to change.

| Call sign | Who | Speaks when |
| --- | --- | --- |
| **Ops** | Gives the tasks | Briefings, stage changes, the clock |
| **Bench** | Looks after the aircraft | In the workshop; before launch about your build ("that seven-inch will not like the warehouse door"); battery warnings |
| **Kestrel** | Watches from the hill | "A post has seen you. Get behind the block." Picture getting weak. Praise for a clean pass |
| **Rook** | The other pilot | Flies beside you or against you (section 3.4); the rival on the times |

How:

- `src/game/radio.ts`, pure logic: a list of lines, each with who says it,
  what sets it off, how important it is and how long before it may be said
  again. One line at a time; an important line cuts in; a pool of variants
  so the same words do not come twice running.
- What can set a line off is already in the mission logic: a stage starting,
  a checkpoint, a mark, a delivery, being seen, the sentry bar passing half,
  the picture falling below half, GPS return starting, a drone lost and why,
  thirty seconds left, battery under a quarter, and "no progress for 25
  seconds", which gets a hint.
- On screen: a strip with the speaker's name and badge and the words. In the
  ears: a radio click in and out, made in code like every other sound here.
- The briefing becomes Ops speaking line by line over the map, and the map
  shows what each line is about.
- About thirty lines per operation and eighty general ones. I write them; the
  owner edits them.

### 3.2 The plan screen (medium)

Built on the briefing map that exists (`src/ui/missionMap.ts`).

The player decides:

- **Where to launch from.** Two or three pads per operation. The map already
  has the named places.
- **The route.** Click to drop up to eight waypoints. The screen answers at
  once, for the aircraft chosen:
  - length and flight time, and how much battery that leaves;
  - how long the route is in view of each sentry post ("about 6 seconds in
    view near the crossroads"), worked out with the same line-of-sight test
    the posts use in flight;
  - where the picture will weaken, from the build's video link.
- **The order** of the things to mark, where the stage allows any order.
- **The aircraft**, with the cautions the briefing already shows.
- **A turn-back point**: Bench calls it when the battery reaches it.

Some of the map is **uncertain**: a sentry post drawn as "somewhere in this
area" until a scouting operation has marked it, or until you see it.

In flight the route shows as a thin line on a small map. After the flight the
debrief draws the route flown over the route planned, with the two sets of
figures side by side.

The plan is saved with the recording. For the lab this is new information:
what the pilot **meant** to do, not only what they did.

### 3.3 Cut scenes: a director (medium)

No video files. Scenes are made in the engine from a short list of shots.

- `src/game/cutscene.ts`, pure data and arithmetic: a shot has a length, a
  camera move (circle a place, glide from A to B, follow something, fly a
  route), and optionally a line of speech, a title or a sound.
- `src/render/director.ts` moves the camera; `src/ui/cine.ts` draws the black
  bars, the words and "hold a key to skip".
- **Launch scene.** Made automatically from the route the player drew: the
  camera flies it at height, then cuts to the drone on the pad. Costs nothing
  per operation.
- **Ending scene.** The game can already fly a recording again exactly. The
  director picks two or three moments from the flight's own events (the
  tightest gap, the touch-down, the lowest pass) and shows each again from
  outside, some in slow motion. This is the scene players will share.
- **While a fresh drone is put on the pad**, the last three seconds of the
  lost one from outside. That wait exists already and is empty today.
- **During flight**, no full cut: taking the picture away from someone flying
  in first person is a crash. An event far away is shown in a small window in
  the corner for a few seconds while the pilot keeps flying.
- **Hand-made scenes** for the first operation of each act and the last of
  the campaign.

The simulation never runs during a scene, so recordings are unaffected.

### 3.4 A valley that moves (medium to large)

Everything here is a function of simulation time, so a recording still flies
again exactly.

- **A patrol vehicle**: a sentry post that drives a road. The gap in its
  round is the way through.
- **A friendly supply truck** that drives a road: something to escort, and
  later a moving flatbed to land on.
- **Rook's drone**: a recording flown again as a drone you can see, to follow
  on a first pass through a building, or to race.
- **An interceptor drone**: comes up when a sentry has seen you for long
  enough, in place of the instant loss, and can be lost among the buildings
  and trees. It flies on the same flight model as yours, so it is fair.
- **Birds** that lift from the trees as you pass. Picture only: they cannot
  touch the drone.
- Sound for each: engines on the road, another drone's motors passing.

### 3.5 Things that change mid-flight (medium)

A short script per operation: *when* something is true, *do* something, once.

- When: a stage is reached, a time passes, the drone comes near a place, an
  event happens (seen, marked, delivered).
- Do: a radio line, reveal a threat, switch a threat on or off, send a
  vehicle down another road, move a drop circle, change the wind, add an
  optional objective, add time.

Examples on operations that exist: in Courier the second party has moved to
the barn when you arrive; in Threading the Needle the jammer comes on
half-way; in Convoy the tanker turns off up the track if the lead truck is
stopped.

Evaluated inside the mission step in simulation time, so it re-flies exactly.

### 3.6 New kinds of stage (medium each)

All of these are flying skills, and **none is a strike**, so all of them are
exported for the lab. The five kinds there are stay.

| Stage | The job | The skill |
| --- | --- | --- |
| Search | Find something that is not on the map, in an area | Flying a pattern, looking while flying |
| Shadow | Keep a moving vehicle in the picture, in a distance band, unseen | Smooth speed control |
| Escort | Stay ahead of the friendly truck and mark what blocks its road | Pacing, planning ahead |
| Moving delivery | Set down on the truck's flatbed while it drives | Matching speed, precise landing |
| Inspect | Fly along a structure at a fixed distance: the power line, the water tower, the bridge | Proximity flying |
| Hold | Stay inside a small volume on a hilltop for a time, in gusts | Hovering in wind |
| Perch | Land on a roof, wait, take off again | Precise landing, energy sense |
| Evade | Lose the interceptor and get home | Flying through gaps under pressure |
| Race | Beat Rook through a course | Speed |

### 3.7 A campaign that connects (small to medium)

- **Three acts** over the operations there are and the new ones: learning the
  valley; keeping it supplied; the jammers.
- **A campaign map** in place of the list: the valley, with operations as
  pins, and what has been marked staying marked.
- **Consequences.** What you mark in a scouting operation is certain on the
  plan screen of later ones; what you miss stays uncertain. Stars open harder
  variants: dusk, wind, fewer drones.
- **Six new operations** built from 3.4 to 3.6, sketched: *Lost Contact*
  (search, then a delivery to what you find), *Shepherd* (escort through the
  village), *Tailgate* (moving delivery), *Wire Walk* (inspect the line and
  the tower), *High Ground* (perch and hold while Rook flies through),
  *Hornet* (evade).

### 3.8 People on the ground (medium) — needs the owner's decision

The requirements say: "Nobody is modelled: there are no people in the world,
as targets or otherwise." Characters on the radio, vehicles and drones need
no change to that. Figures you can see do.

If the owner wants them, the proposed rule is:

> People appear only on the pilot's own side: at the launch pad, receiving
> supplies, as the party to be found in a search. Nobody is ever a target,
> nobody is ever harmed, and no figure stands where a strike stage is flown.
> The other side is never shown.

A test on the mission data would hold the last sentence but one. Figures
would be simple and made in code like everything else: a crew that waves you
off the pad, a party that comes out for the supplies.

Recommendation: build 3.1 to 3.7 first. They do not need this decision, and
they are most of the difference.

### 3.9 Voices — needs the owner's decision

| Option | Cost | Result |
| --- | --- | --- |
| Words on screen with radio clicks (recommended first) | None | Works everywhere, reads well, nothing to download |
| The browser's own speech | None | Free, but sounds different on every device and cannot be made to sound like a radio |
| Recorded lines | About 300 lines to record or license; a few megabytes | The real thing; could be lab members |

## 4. Rules this work keeps

- **The quad flies the same.** Nothing here touches the flight model.
- **Recordings still fly again exactly.** Whatever affects the flight or the
  score is worked out in the mission step from simulation time and state.
  Scenes never run the simulation. Birds and other dressing cannot touch the
  drone.
- **The data gains.** New stage kinds are exported; the plan and the radio
  lines shown are saved with the recording (a hint given is something a
  study wants to know). Strike stages stay out of the export.
- **Content limits stay**: a fictional valley, no real tactics or figures of
  real systems, threats that are rules of a game. One change is proposed, in
  3.8, and only if the owner says yes.
- **This game's own look and words.** The structure is common to the genre;
  nothing is copied from a particular game.
- **Still one page, nothing to download** through 3.7. Everything is made in
  code, as now.
- **Speed.** A few vehicles and figures, drawn in batches; the corner window
  is small and short-lived. Checked in the same software-rendered browser as
  everything else, and on a real machine by the owner.

## 5. Order of building, and what the player sees after each

| Step | Builds | After it |
| --- | --- | --- |
| 1 | Radio, the cast, spoken briefings, title cards (3.1) | Every operation that exists has people in it |
| 2 | The plan screen, plan against flown in the debrief (3.2) | A reason to read the map; a second attempt differs from the first |
| 3 | The director: launch and ending scenes, the lost-drone replay (3.3) | Operations start and end like a game |
| 4 | Scripts on the eleven operations there are (3.5) | Surprises |
| 5 | Patrol vehicle, supply truck, Rook's drone, birds (3.4); search, escort, shadow, inspect (3.6); three new operations | New things to do |
| 6 | Interceptor, moving delivery, hold, perch; three more operations; acts and the campaign map (3.7) | A campaign |
| 7 | People on the ground (3.8) and recorded voices (3.9), if wanted | |

Steps 1 to 3 change how every operation feels and are the recommended start.
Each step ends with tests, a browser run, and the documents brought up to
date, as with every milestone so far.

## 6. What is needed from the owner

1. **People on the ground: yes or no** (3.8). Not needed before step 7.
2. **Voices: which option** (3.9). Step 1 ships with words on screen either way.
3. **Which way the new operations lean.** The plan makes all six without a
   strike, because those are varied, they are the flying the lab can use, and
   the campaign has four strike operations already. Say if the balance should
   be different.
4. **Names**: the cast, the acts. Placeholders until changed.
5. **Play-testing by hand.** Whether a line is funny, a scene too long or an
   interceptor fair cannot be judged by a script. This needs a person, as the
   balance of the workshop does.

## 7. Risks

- **Scenes that outstay their welcome.** Short by default, skippable always,
  never shown twice in a row on a retry.
- **Radio that nags.** Limits on how often anyone speaks; a setting for
  "important only".
- **Planning that slows the start.** A ready-made route is always offered:
  one key accepts it.
- **Moving things that break exact re-flying.** Guarded by the test that
  already flies every kind of recording again.
- **Size of the work.** It is seven steps, each useful by itself, so it can
  stop after any of them.
