# Plan: pilot accounts, flight telemetry and replay

Status: **proposal. Nothing here is built.** Requested by the owner on
2026-12-07: name-only accounts, a store of each player's control inputs, replay
of a run for the player, and the same data kept "for ourselves" as input for
drone-training work later.

## 1. What is being asked, in the game's terms

| Asked | Becomes |
| --- | --- |
| "Simple account with just their name" | A call-sign the player types once. No email, no password. The browser holds a random identity behind it |
| "Store of their mouse commands" | A recording of the controls of every flight: the four stick values (from keyboard, gamepad or radio; the mouse does not fly the drone), arming, resets, view changes |
| "Replay their run for them" | A replay screen: the recorded flight played back with the camera on the drone, pause and scrub |
| "Store it for ourselves" | Runs uploaded to a database we control, only from players who agreed |
| "Input data for drone training" | A dataset of state and action pairs with enough context to be useful: what the pilot could see, what they did, on which task, with what result |

## 2. What already exists

- A flight recorder (`src/training/recorder.ts`) used by the lessons: 50
  samples a second of time, position, attitude, velocity, the four sticks,
  height, voltage and armed state. Operations and free flight do not use it yet.
- Ghosts: a pose-only track of the best lesson run, kept in the browser.
- A deterministic simulation: fixed 1 kHz step, seeded noise, no random numbers
  in `src/sim` or `src/game`. The same inputs give the same flight on the same
  build and the same JavaScript engine.
- Hosting is a static site (GitHub Pages). There is no server and no database.

## 3. Architecture

```
browser (the game)                       hosted backend                  offline
------------------                       --------------                  -------
recorder  -> run file (compressed)  -->  object storage: one file per run
identity  -> anonymous sign-in      -->  auth: one random id per browser
call-sign, consent, run summary     -->  database: pilots, runs, consents
replay    <- my runs                <--  database + storage (own rows only)
                                         export script  ----------------> dataset files
```

The game stays a static site. It talks to the backend straight from the
browser with a public key; the database's own access rules decide what that
key may do (insert a run, read and delete your own).

### Backend: recommendation

**Supabase** (hosted Postgres, sign-in, file storage, access rules, a browser
client). Reasons: anonymous sign-in is built in; runs sit in ordinary SQL
tables that are easy to query and export; one account covers everything; no
server code of ours to run.

Things to know (from memory of their published plans; check current numbers
before relying on them): the free plan has limits of roughly 500 MB of
database and 1 GB of files, and pauses a project that goes unused for a week.
A paid plan is about 25 US dollars a month.

Alternative if a lot of data is expected or the pause is a problem:
**Cloudflare** (Workers for a small API, D1 for the tables, R2 for the files).
More generous free limits and no pausing, at the cost of a small API we write
and maintain.

Not suitable: keeping it all in the browser (nothing reaches us), or GitHub
itself as a store (no safe way for players' browsers to write to it).

## 4. Identity with only a name

- On first upload the game signs the browser in anonymously: a random id and
  a secret that stay in that browser. The player picks a call-sign.
- No email and no password means **the account lives in that browser**.
  Clearing site data or changing device loses it. To carry it over, the game
  can show a recovery code to write down. Decide whether that is wanted.
- Call-signs: unique or not, shown to others (a leaderboard) or not. A public,
  unique name invites impersonation and needs a filter for offensive names. A
  private one needs neither.
- Players are told not to use their real name.

## 5. What a recorded run holds

Header (small, also a row in the database):

- run id, pilot id, time, game version and build hash
- what was flown (lesson, operation or free flight), assist, airframe, rates,
  camera tilt, wind, view (first or third person)
- control type (keyboard, gamepad or radio), frame rate
- result: completed or not, score, time, drones lost, crashes and their causes

Body (the compressed file):

- **Controls** at the rate the game reads them (once per frame): the four
  stick values, arm and reset events, with the simulation tick each applies to.
  Together with the start state this is enough to fly the run again exactly.
- **State** at 50 Hz: position, attitude, velocity, body rates, motor
  commands, height, battery, plus mission events (marker passed, target
  marked, drone lost).

Size, to be measured in phase 0: the existing recorder writes 72 bytes a
sample, 3.6 kB a second. Packed as 16-bit numbers and compressed, a
three-minute run should come to roughly 60 to 120 kB, so 1 GB holds on the
order of ten thousand runs.

Camera pictures are **not** uploaded. Because the simulation is deterministic,
frames can be rendered again offline from a stored run when a dataset needs
them.

## 6. Replay

- Replay plays the stored **state** track, so it still works after the flight
  model changes and on any browser.
- Flying the run again from the stored **controls** is used to check a run is
  genuine and to regenerate pictures. It is exact only on the same build and
  JavaScript engine: browsers differ in the last digit of some maths
  functions, and that grows over a flight. So: a tolerance, and a pinned
  engine for the offline tools.

## 7. Consent and privacy: needed before the first upload

This is collecting data from people, so it has to be asked for, not assumed.

- **Opt-in, off by default.** The game plays the same without it. Nothing is
  sent before the player says yes on a screen that states in plain words what
  is stored, why, who can see it and for how long.
- **What is stored:** call-sign, a random id, the runs as in section 5, the
  control type and browser family. **Not stored by us:** email, real name,
  location. The host sees IP addresses as any web service does; our tables do
  not keep them.
- **Delete and export:** a button that deletes the pilot and all their runs,
  and one that downloads them.
- **Age:** children's data has its own laws in most places. Simplest is a
  stated minimum age (16 or 18) and a tick box.
- **Purpose and permission:** the consent text must say the flights may be
  used to train and evaluate machine-learning models, and whether an
  anonymised dataset may be published. Changing the purpose later means asking
  again.
- **If this is research at a university or a company,** collecting data from
  people may need ethics review (an IRB or its equivalent) before it starts.
  That is the owner's to check; this plan cannot answer it.
- A short privacy note linked from the title screen, with a contact address
  for requests.

## 8. Use as training data, and one limit

What the data supports: learning to fly from human demonstrations (state to
stick commands), with or without pictures rendered offline; studying how
people learn (the lessons give graded attempts over time); comparing control
types and assists.

Things that make it usable: every run carries the game version and settings;
runs are labelled with the task and the outcome; the flight model's parameters
at each version are in the repository.

**Limit.** The export for model training will cover flying: routes, gates,
buildings, hovering, landing, the flight school. It will not include the
strike stages (flying into a target). A dataset of people steering a drone
into vehicles is training data for an attack drone's terminal guidance,
whatever the setting it was recorded in, and that is outside what this project
builds. It follows from the content limits already in `requirements.md`.
Strike runs are still recorded for the player's own replay and score.

## 9. Abuse and data quality

- Access rules: a browser can insert runs for its own id and read or delete
  only its own. Size and rate limits per pilot.
- Forged or broken uploads: re-fly a sample of runs offline from their
  controls and compare with the stored state.
- Bots and scripted pilots are marked (the browser checks in `tools/` already
  fly the game with scripts; those must never upload).
- Every change to the flight model bumps a version, so old and new runs are
  never mixed unknowingly.

## 10. Phases

| Phase | What | Needs from the owner | Done when |
| --- | --- | --- | --- |
| 0 | Record every flight locally (operations and free flight too), a replay screen, "save this run to a file". No server, no upload | Nothing | A run can be replayed and its file size is measured; re-flying it from its controls reproduces it within a stated tolerance in a test |
| 1 | Backend, anonymous identity and call-sign, the consent screen, upload, "My flights", delete and export | Backend account; answers to section 11 | A consenting browser's run appears in the database and can be replayed from it; a non-consenting browser sends nothing (checked by watching the network); delete removes everything |
| 2 | Leaderboards and best-run ghosts per operation (optional; a reason for players to upload) | Decision on public names | A second browser sees the first one's best time and can fly against its ghost |
| 3 | Dataset tools: export to files a training script can read, the re-fly check, offline rendering of camera frames, a data sheet describing contents, versions and consent | What the data is to train | A documented dataset built from real uploads, without strike stages |

Phase 0 can start at once. Phases 1 to 3 wait on the answers below.

## 11. Needed from the owner

1. **What the data is for.** Which model or study: flying from state, flying
   from pictures, how people learn? It decides what must be recorded.
2. **Who is responsible for the data,** and whether this is research under an
   institution (then ask about ethics review before phase 1).
3. **Backend choice and an account.** For Supabase: create a project, send
   its URL and its public ("anon") key, which are safe to put in the game, and
   run the SQL that phase 1 will provide; or approve access so it can be set
   up from the session. No secret key goes in the repository or the chat.
4. **Minimum age,** and whether call-signs and scores are public.
5. **Consent wording and a contact address** to show players, and whether the
   dataset may be published later.
6. **Recovery codes** for moving an account to another device: wanted or not.

## 12. Risks

- A free backend pausing or filling up; watch usage from the first week.
- Players losing accounts with their browser data (section 4).
- Consent that does not cover a later use; get the purpose right first.
- Runs recorded on different game versions being mixed in training.
- Low frame rates: the controls are read once per frame, so a 20 fps player's
  inputs are coarse. The frame rate is stored so such runs can be filtered.
