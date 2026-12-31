# Plan: pilot accounts, flight telemetry and replay

Status: **phases 0, 1 and 3 are built (2026-12-07).** The game sends flights
to the owner's database and reads the leaderboard from it. The export runs on
the owner's machine with the project's secret key, and has been run there
against the real database on its test flights. Phase 2 (ghosts of
leaderboard flights) is not built.
Requested by the owner on 2026-12-07: name-only accounts, a store of each
player's control inputs, replay of a run for the player, and the same data
kept "for ourselves" as input for drone-training work later.

## Decisions (owner, 2026-12-07)

| Question | Answer | What follows |
| --- | --- | --- |
| What is the data for? | Learning to fly from state, and studying how people learn | Record state and controls, not pictures. Every run carries the pilot, the task, the attempt number and the result, so a pilot's progress over time can be read off |
| Ethics review | Done by the owner's lab; not this project's concern | No ethics text in the game |
| Consent | Handled by the lab where people are recruited | No consent screens. Section 7 is reduced to the one thing the game itself still owes a visitor: see "Notice" below |
| Leaderboard | Public | Username, operation, score, time and assist are readable by anyone |
| Account | A username and nothing else | The username *is* the account: typing it on any device continues that pilot. No password, so anyone who knows a username can fly under it. Accepted for a recruited group; a PIN can be added if the game is opened wider |
| Recovery codes | Not wanted | None |

**Notice.** The site is public, so people who were never recruited will find
it. Only someone who has entered a username is recorded, and the box where it
is entered says in one line that flights are then recorded for the study.
Nobody is recorded silently.

*Changed by the owner, 2026-12-31: the line was taken off the box where the name
is entered. It is now only on the pilot screen, which a pilot reaches after
entering a name, so a visitor is no longer told before recording starts.*

**Raw recordings are private to the lab.** Browsers may add a recording; they
may not read or list recordings. Only the leaderboard is public.

**No self-service delete.** Without a password the game cannot tell who is
asking. Removal is on request to the lab.

Still open: whether usernames are chosen freely or handed out as codes by the
lab (codes are cleaner on a public leaderboard).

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

*Superseded in part by the decisions above: the username is the account, with
no browser-bound identity and no recovery code. Kept for the reasoning.*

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

*Superseded by the decisions above: consent and ethics are the lab's, outside
the game. What remains in the game is the one-line notice. Kept as a checklist
for the lab.*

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

## 9a. Phase 0 as built

- Every flight is recorded: lessons, operations and free flight
  (`src/telemetry/`). Controls are kept exactly as the simulation received
  them; to make that possible the game now rounds the sticks to 32 bits and
  the input rate to whole hertz before the simulation sees them.
- Things done to the quad from outside the simulation are events: put on the
  pad (with the battery state), armed, disarmed. With those and the controls,
  `refly()` reproduces a flight **bit for bit**: tests cover rate mode and
  Easy, 30 to 144 frames a second, wind, both airframes, a crash and a fresh
  drone, a disarm in the air, and a flight through trees on the real map. A
  browser run checks the same against a live flight flown with real keys,
  through a crash and a respawn: difference 0.
- A run whose settings were changed mid-flight, or that a test hook moved, is
  marked `inexact`: its state track is still what happened, but it is not
  expected to re-fly.
- Replay from the after-action screens and from the pause menu, with a time
  bar, 0.25x to 4x, first or third person, the pilot's sticks, and "Save to a
  file" (the same bytes an upload will send, gzipped).
- **Measured size:** 39 bytes of state 50 times a second plus 22 bytes per
  control change. A keyboard flight came to 2.7 kB a second raw and 1.7 kB a
  second gzipped, so about 0.3 MB for three minutes: **three times the
  estimate in section 5**, because 32-bit positions do not compress well. At
  that size 1 GB holds about 3 000 three-minute runs. Storing differences
  between samples before compressing would bring it down a good deal; left
  for a later format version, when the volume is known.
- Not done in phase 0: keeping past runs in the browser (only the flight just
  flown can be replayed), and replaying a run on a build with a different map.

## 9b. Phase 1 as built

- **Database** (`supabase/schema.sql`, run once by the owner): `pilots`
  (the username, lower case, 3 to 20 of a-z 0-9 _ -), `runs` (one row per
  flight: who, what, on which settings, how it ended, score, size, where the
  file is), a private storage bucket `runs` for the recordings, and a public
  view `leaderboard` (each pilot's best completed flight of each operation:
  username, score, stars, time, assist, date, and nothing else).
- **Access.** The game's public key may add a pilot, a flight and a file, and
  read the leaderboard. It may not read, list, change or delete flights or
  files. `tests/schema.test.ts` runs the script in an in-memory Postgres and
  checks exactly that as role `anon`. One consequence found there: signing in
  cannot be an upsert (that needs a right to read), so it is a plain insert
  and "duplicate" means "this pilot exists".
- **Pilot name.** A chip on the title screen says "Not recording" or the
  pilot's name. The pilot screen has the one notice (what is recorded, that
  it goes to a research study, that scores are public), the name box, and
  "Stop recording". No other consent text, by the owner's decision.
- **What is sent, and when.** Every flight of a named pilot of 3 seconds or
  more in which the motors were started: when a lesson or operation ends
  (completed or failed), and when any flight is left, restarted or replaced
  (abandoned; free flights are "free"). Failed and abandoned attempts are
  kept on purpose: the study is about learning. Flights driven by the test
  hooks are never sent.
- **Queue.** A flight goes into a queue in the browser (IndexedDB) first and
  is sent from there: pilot, file, then row. No connection, a service that is
  down, or a database not yet set up leave it queued; it is retried on the
  next flight, on the next visit and when the browser comes back online. Only
  a row the database rejects as wrong (400, 413, 422) is dropped.
- **Leaderboard** screen from the title screen and from an operation's
  after-action screen; the pilot's own row is picked out.
- **Checked:** 17 tests of the uploader against a scripted stand-in, 8 of the
  database rules, and `tools/upload-test.cjs` in a browser with a stand-in
  database: nothing sent without a name; a free flight and a completed
  operation sent with the right rows and a file that unpacks to that flight;
  no double send; the leaderboard; an offline flight surviving a reload and
  going out when the line is back; "Stop recording".
- **Checked against the real database** once the owner had run the script:
  each request the game makes (add a pilot, the same pilot again, a bad name,
  upload a file, the same file again, add a flight, the same flight again,
  read the leaderboard) answered as the stand-in does, and each thing the
  public key must not do had no effect (read a recording back, list files,
  read, change or delete a flight). Then `LIVE=1 node tools/upload-test.cjs`:
  a real browser sent a free flight and a completed training flight, and the
  leaderboard returned the pilot. The test pilots are named `zz-test-...`.
- Not built: deleting one's own data (by request to the lab), keeping past
  runs to replay later, ghosts of leaderboard runs, the training export.

## 9c. Phase 3 as built: the export

Run on the lab's machine: `npm run export`. It needs the project's **secret**
key, in a file `.env.export` (ignored by git) or the environment variable
`SUPABASE_SECRET_KEY`. The key never goes in the game or the repository.

For every flight in the database that passes the filter (pilot, task, kind,
since, limit; test pilots `zz-test-...` are left out by default):

1. download the recording and read it;
2. **check it** by flying it again from its controls in the world rebuilt
   from the game's code (the map, plus the solid parts of the lesson or
   operation), and compare with the stored positions: `exact` (2 mm),
   `close` (0.5 m), `diverged`, or `skipped`. A check, not a filter: flights
   from other browser engines or other builds are expected not to be exact,
   and their stored state is still what happened;
3. work out **the goal** at each moment from the operation's definition and
   the notes in the recording: the next marker, the next landing circle, the
   pad when returning, the nearest thing still to be marked; none for
   lessons, free flight and moving things;
4. **leave out the strike stages**, with 150 ms before each, and the whole
   flight when the operation has nothing else. An operation this build does
   not know is left out whole, because its strike stages cannot be told apart;
5. write `flights/<id>.npy`: a float32 array, one row per state sample (50 a
   second), 32 columns: time, episode, stage, state (position, attitude,
   velocity, body rates, motors, battery, flags), goal, and the action (the
   four sticks in force at that instant).

Plus `index.csv` (every flight, with or without a table: pilot, **attempt
number per pilot and task**, how it ended, score, crashes, the check's
verdict, why it was left out), `columns.json`, and a `README.md` data sheet
with units, frames, what the sticks mean in each assist, how to split
episodes, and counts.

A bad flight never stops an export: it is listed with the reason.

**Checked:** 24 tests of the pieces (file format against NumPy's header rules,
paging and filters, goals stepping through the tutorial's markers, strike
stages gone with their margin, the re-fly verdicts, attempt numbering, every
way a flight can be left out). `npm run export:selftest` flies scripted
flights with the game's code, serves them from a stand-in database on the
same machine, runs the real export, and checks the files, loading them with
NumPy where Python has it: exact re-fly for all, shapes and row counts right,
states finite, quaternions unit length. With a key that is not the secret one
it reports that no flights came back and writes nothing.

**Run against the real database by the owner** (2026-12-07, on their own
machine, with their secret key): it listed the three test flights, wrote
tables for two, found one exact on re-fly (flown with keys in a browser) and
did not fly the other (driven by test hooks, so marked inexact), and listed
the third as "run file is cut short", which is right: that one was a
ten-byte file put there by hand to probe the storage rules. So the secret key
is accepted as sent, private files download, and a bad recording is listed
without stopping the export, all on real infrastructure. Not yet seen: an
export of flights by real pilots, or of flights from Firefox or Safari.

Not built: pictures rendered from the recordings; goals for lessons; Parquet
or other formats.

## 10. Phases

| Phase | What | Needs from the owner | Done when |
| --- | --- | --- | --- |
| 0 | Record every flight locally (operations and free flight too), a replay screen, "save this run to a file". No server, no upload | Nothing | A run can be replayed and its file size is measured; re-flying it from its controls reproduces it within a stated tolerance in a test |
| 1 | Backend, anonymous identity and call-sign, the consent screen, upload, "My flights", delete and export | Backend account; answers to section 11 | A consenting browser's run appears in the database and can be replayed from it; a non-consenting browser sends nothing (checked by watching the network); delete removes everything |
| 2 | Leaderboards and best-run ghosts per operation (optional; a reason for players to upload) | Decision on public names | A second browser sees the first one's best time and can fly against its ghost |
| 3 | Dataset tools: export to files a training script can read, the re-fly check, offline rendering of camera frames, a data sheet describing contents, versions and consent | What the data is to train | A documented dataset built from real uploads, without strike stages |

Phase 0 can start at once. Phases 1 to 3 wait on the answers below.

## 11. Needed from the owner

*Answered on 2026-12-07 except the backend. What is still needed: a Supabase
project (its URL and its public key), one SQL script run in its SQL editor,
one approval so the session can reach it for testing, and whether usernames
are free choice or lab-issued codes.*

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

---

## Added 2026-12-11: what the data holds, and what it is for

The owner asked whether this is data of use for training a real drone, with
exact telemetry, rotor states, thrust and angles.

- The recording holds controls and a fifty-a-second track. Rotor speeds,
  thrust per rotor, specific force, angles and current are now written by the
  export on request (`npm run export -- --full`), recomputed by flying each
  recording again. They are exact for the simulation.
- None of it is measurement of a real aircraft. The aircraft is an estimate,
  there is no sensor noise or delay, there are no pictures, the action is a
  stick, and most pilots are learners.
- Good for: how people learn (the study's own question), and imitation or
  offline reinforcement learning inside this simulator.
- To matter for a real aircraft: choose the aircraft and the commands its
  flight controller takes; fit the simulator to it from measured flights; add
  a sensor model; treat radio or gamepad flights in the non-Easy assists as
  the training set.
