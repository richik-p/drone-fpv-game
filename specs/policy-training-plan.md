# Plan: the flights as training data for drone control policies

Status: **steps 1 to 3 are built, in MuJoCo; step 4 in part; the rest is plan.**
Section 0 says what was built and where it departs from the plan below it.

Asked by the owner on 2026-12-12: "can this data be integrated with physics
sim so that the data is relevant to drone policy training?"

## 0. As built (2026-12-12)

The owner chose the simulator: "use mujoco or something lightweight".

| Step | State |
| --- | --- |
| 1. An export made for learning | **Built.** `npm run export -- --learn`. Robotics axes, the command as thrust and body rates, the aircraft as a file, each task's geometry. Not built: a per-row goal for lessons (operations have one), and a registered Minari dataset; `python -m sticktime.pack` writes flat arrays in the D4RL layout |
| 2. The flight model from Python | **Built another way.** Not a bridge to the game's TypeScript: the game's aircraft in MuJoCo, with a Gymnasium environment on it. Since the two agree to floating point (next row), the bridge would add nothing |
| 3. The aircraft in a research simulator, and a number for the gap | **Built, in MuJoCo.** Seventeen reference flights, four aircraft, up to 38 m/s: the two simulators end within 0.00000002 m. A plain model without the aerodynamics is 2 to 5 cm off after a second near a hover and 10 to 15 m off after two seconds in a sprint |
| 4. Relabelling, and the proof | **Relabelling built** (`python -m sticktime.track`): recorded paths followed on a changed aircraft to within about 9 cm. **The proof is not made**: no policy has been trained |
| 5. The policy back in the game | Not started |
| 6. A real aircraft | Not started. Needs hardware |

Two things turned out differently from what the plan assumed:

- **The goal was already in the tables for operations.** Section 1 said the
  export did not say what the pilot was flying to. It did, for operations;
  what was missing was the geometry, the goal for lessons, and the goal as
  the drone sees it. The first and third are now written.
- **Agreement was far closer than a "gap" figure suggests.** The plan expected
  to tune and then publish what remained. Because MuJoCo was given the game's
  own forces and uses the same integrator, nothing remained in free air. The
  gap that is worth publishing is the other one: what a plain model misses.

Everything measured so far is on flights flown by a script. The export of
pilots' flights needs the owner's key; the commands are the same.

## Short answer

Yes. The game already is a physics simulator, and a recording already flies
again exactly inside it. Two things are missing before the flights matter to
someone training a policy:

1. **The data is not yet in the shape a learning pipeline takes.** The action
   is a stick, the goal of the flight is not in the tables, and the files are
   in this game's own layout.
2. **Nobody has measured how close this simulator is to another one, or to a
   real aircraft.** Without that number, a policy trained on this data is a
   policy for this game.

Both can be fixed without any hardware. Relevance to a **real** drone needs a
third step that does need hardware: fitting the simulated aircraft to a real
one. Sections 4 and 5 give the work in that order.

One thing to be plain about: **recorded commands are never "played back" in
another simulator.** A quadrotor is unstable, so the same commands in a
slightly different model put the drone somewhere else within a second or two.
The flights are used in the four ways of section 3 instead.

## 1. What there is today

| | |
| --- | --- |
| Recording | Sticks at every change, state fifty times a second, events (spawn, arm, load), the exact aircraft (`build.params`), wind, assist, input device |
| Re-fly | A recording flies again tick for tick in this simulator (1 kHz) |
| Export | `flights/*.npy` (32 columns, 50 Hz) and, with `--full`, `flights_full/*.npy` (50 columns, 250 Hz by default: rotor speeds, thrust per rotor, specific force, angles, current) |
| Flight model | Rigid body, four motors with their own lag, propeller thrust falling with airspeed, drag, ground effect, prop wash, battery sag, wind. All of it estimated, none of it measured |
| Not there (when this was written) | Where the gates, pads and obstacles were; what the pilot was trying to reach in a lesson (for operations it was there); commands in physical units; any sensor noise or delay; pictures |
| Never there | Strike stages (R-61). That does not change |

The workshop adds something useful that most datasets lack: every flight
carries the **exact dynamics it was flown on**, and pilots fly many different
aircraft. That is the raw material for policies that must cope with more than
one airframe.

## 2. What can cross to another simulator

**The commands, once they are in the right units.** A stick position means
nothing outside this game. But in rate mode the stick is a request for a turn
rate about each axis plus a throttle, and the inner loop of the flight
controller does the rest. "Collective thrust and body rates" is the command
most learned quadrotor policies give, and in the comparison by Kaufmann,
Bauersfeld and Scaramuzza it was the one that stayed robust to model error
when taken from simulation to a real quadrotor [1]. The policies that raced
human champions use it too [2, 3]. So the export should write, for every row:

- the turn rate the inner loop was asked for, in rad/s, about each body axis;
- the collective thrust asked for, per unit of mass, in m/s².

These come from flying the recording again, like the full-rate tables. In the
Easy and self-levelling assists the stick is not a rate, but the outer loop
still hands a rate to the inner loop, so those flights get the same columns,
labelled as "pilot plus assist".

**The paths.** Position, velocity and attitude over time do not depend on
whose motor model produced them, as long as the other aircraft is able to fly
them. A racing line through a doorway, an approach to a landing, a recovery
from a bad attitude: these are demonstrations of *what* to do.

**The tasks.** Where the gates and pads stand, what is solid, how the wind
blows. With those written out, the same course can be built in another
simulator and a policy there can be scored against the people who flew it
here.

## 3. Four uses, from least to most dependent on matching physics

**A. Start states, task sets and a human baseline.** Begin reinforcement
learning episodes from states people actually reached (mid-course, mid-turn,
close to a wall) instead of always from the pad; take the courses people flew
as the task set; report the policy against human times and smoothness.
Hardly depends on the model at all. Works today for anything flown here.

**B. Tracking human paths under changed dynamics.** In the target simulator,
a tracking controller follows each human path while mass, thrust, drag, motor
lag and delay are varied. What is stored is the state and the command *that
simulator* needed. The result is a second dataset whose actions are right for
the target aircraft and its neighbours, and a list of the segments that the
target aircraft could not fly. This is the step that turns "data from a game"
into "data for the simulator the lab trains in".

**C. Imitation first, reinforcement learning after.** Train a policy to copy
(observation, command) pairs, then improve it by reinforcement learning in
the target simulator; or use an offline method on the dataset and go online
afterwards [9]. The measure of whether the data is worth having is here: does
a policy that started from the flights learn faster, or end better, than one
that started from nothing? If it does not, the plan says so.

**D. Models of the pilots themselves.** How skill grows with attempts, what
separates a pilot who crashes from one who does not, opponents and ghosts
that fly like people. This is the study's own question ("how people learn")
and needs no transfer to anything.

## 4. Work, in order

Sizes: **small** is about one working session, **medium** two or three,
**large** more than that or dependent on other people.

### Step 1. An export made for learning (medium, needs nothing from the lab)

- **Task files.** One `tasks/<task>.json` per lesson and operation: gates and
  checkpoints, pads, drop circles, the solid boxes and capsules, a height
  grid of the ground, wind, the spawn. Per row of every flight: which goal is
  next and where it is relative to the drone, in the drone's own axes.
- **Commands in physical units**, as in section 2, beside the raw sticks.
- **A second set of axes.** This game has Y up and the nose along −Z. Most
  robotics code has Z up and the nose along +X. Write both, with a test that
  converts one into the other and back.
- **Episodes with endings.** Each flight split at every fresh drone, with how
  it ended: landed, crashed, out of time, called off.
- **Labels to filter on**, most of which the index has already: input device,
  assist, attempt number, score, whether it flies again exactly. Add a ready
  "skilled" subset: radio or gamepad, rate mode, top quarter of scores.
- **One standard container** as well as the `.npy` files. Recommendation:
  the Minari layout (observations, actions, terminations, truncations), the
  maintained successor of the D4RL format [9], because the Gymnasium tools
  read it directly. The lab may prefer another; see section 7.
- Done when: a NumPy and a PyTorch loader in `tools/` read a dataset and
  print one batch; the round trip of axes is tested; strike rows are still
  absent.

### Step 2. The flight model outside the game (medium)

- **A Gymnasium environment around the existing simulation.** The flight
  code is plain TypeScript with no browser in it; the tests and the export
  already run it in Node. A small Node process steps many drones and talks to
  Python over a pipe. Same observations and commands as step 1, same tasks.
  How fast it runs is not known and is the first thing to measure.
- **A model card per aircraft.** The equations, and every number in
  `QuadParams`, as a JSON file and two pages of text, so that somebody else's
  simulator can be set up as the same aircraft.
- Done when: a random policy and a scripted hover run through the Python
  interface, and a flight recorded in the browser gives the same states when
  its commands are fed through that interface.

### Step 3. The same aircraft in the lab's simulator, and a number for the gap (medium to large; needs the lab's choice of simulator)

- Set up the stock five-inch in the simulator the lab trains in. Candidates
  with open code: Flightmare [4], gym-pybullet-drones [5], RotorPy [6],
  OmniDrones on Isaac Sim [7], Aerial Gym [8], and the simulator of "Learning
  to Fly in Seconds" [10].
- **Parity test.** Start both simulators in the same state, give both the
  same commands (steps, doublets, sweeps, and two-second pieces of human
  flights), and plot how far apart velocity and attitude drift over 0.5, 1
  and 2 seconds. Tune what is tunable, then publish the figure that remains.
- That figure is what "integrated with a physics simulator" means in
  practice: it tells a reader how far to trust a policy carried from one to
  the other.

### Step 4. Relabelling and the proof (large)

- The pipeline of use B, run over the skilled subset.
- Three training runs on two or three tasks (a gate course, a landing, a
  doorway): from nothing; from human start states; from imitation. Curves of
  reward against samples. Human times on the same tasks beside them.
- One page of results, including what did not help.

### Step 5. The policy comes back into the game (medium)

- Run a trained policy in the browser (exported to ONNX) as a ghost to race,
  shown on the leaderboard as what it is.
- Pilots then fly against the lab's policy, which gives the lab flights of
  people trying to beat it. Fun for the pilots and a second round of data.

### Step 6. A real aircraft (large; needs hardware and the lab's own safety process)

Only if the lab wants a policy that flies outdoors. This is task T-73.

- Choose one airframe and the commands its flight controller accepts.
- Measure it: weight and balance, thrust and current against throttle on a
  stand or from hover logs, flight-controller logs of real flights with motor
  speed telemetry. Fit mass, inertia, thrust and torque maps, motor lag,
  drag, sag and loop delay to those logs. NeuroBEM is the reference for how
  far such fitting can go and how to check it [11].
- Put the fitted aircraft in the catalogue and give pilots a study link that
  pins them to it (the link that pins the stock five-inch exists already).
- Add what a real drone's state estimate looks like to the observations:
  noise, delay, dropouts.
- From there it is the usual recipe: train with the dynamics varied,
  command thrust and rates, estimate state on board. Swift also learned a
  correction to its simulator from real flights [2].
- A check that needs no hardware and can be done earlier: compare how our
  pilots fly (speeds, turn rates, stick activity) with the piloted flights in
  the public "Race Against the Machine" dataset of real racing [12].

None of step 6 can be verified from the game. It is listed so that the path
is visible, not as something the game delivers.

## 5. What the data is good for after each step

| After | Good for | Not yet good for |
| --- | --- | --- |
| Today | Studying how people learn; baselines inside this game | Anything outside this game |
| Steps 1 and 2 | Imitation and offline reinforcement learning in a standard format; any lab can load it and run this simulator from Python | Claims about other simulators |
| Step 3 | Stating how well results carry to a named research simulator | Claims about real aircraft |
| Step 4 | Starting policies in that simulator from human flights, with measured benefit | Real aircraft |
| Step 6 | Sim-to-real work on the fitted aircraft | Other aircraft, until they are fitted too |

## 6. Limits that stay

- **Most pilots are learners.** That is the point of the study and a weakness
  for imitation. The skilled subset will be small at first.
- **Keyboard flights** are on-off inputs. Keep them for the study of
  learning; leave them out of imitation.
- **Easy-assist flights** are the pilot plus an autopilot. Labelled, usable
  for paths and start states, not as examples of rate-mode control.
- **No pictures.** The owner chose flying from state. Because a recording
  flies again exactly, camera frames could be rendered from old flights later
  without flying anything again.
- **Input timing.** Sticks are read once per drawn frame, so the pilot's
  command has the frame rate of their machine in it. The index records it.
- **Strike stages are not exported**, in any format, at any step.

## 7. What is needed from the owner or the lab

1. Which simulator the lab trains in (decides step 3).
2. Which tasks matter most: gates at speed, landing, flying through
   openings, hovering in wind. The curriculum can be tilted toward them.
3. Which dataset format they already use, if any.
4. Whether a real aircraft is in scope, and which one (decides step 6).
5. Whether other pilots' recordings may be shown as ghosts (still open from
   the telemetry plan; step 5 touches it).

Steps 1 and 2 depend on none of these and are the recommended start.

## Sources

Titles checked against arXiv on 2026-12-12. What each is cited for is this
plan's reading of it.

1. Kaufmann, Bauersfeld, Scaramuzza. "A Benchmark Comparison of Learned Control Policies for Agile Quadrotor Flight." arXiv:2202.10796.
2. Kaufmann et al. "Champion-level drone racing using deep reinforcement learning." Nature, 2023. (Not on arXiv; not re-read for this plan.)
3. Song et al. "Reaching the Limit in Autonomous Racing: Optimal Control versus Reinforcement Learning." arXiv:2310.10943.
4. Song et al. "Flightmare: A Flexible Quadrotor Simulator." arXiv:2009.00563.
5. Panerati et al. "Learning to Fly — a Gym Environment with PyBullet Physics for Reinforcement Learning of Multi-agent Quadcopter Control." arXiv:2103.02142.
6. Folk et al. "RotorPy: A Python-based Multirotor Simulator with Aerodynamics for Education and Research." arXiv:2306.04485.
7. Xu et al. "OmniDrones: An Efficient and Flexible Platform for Reinforcement Learning in Drone Control." arXiv:2309.12825.
8. Kulkarni et al. "Aerial Gym Simulator: A Framework for Highly Parallelized Simulation of Aerial Robots." arXiv:2503.01471.
9. Fu et al. "D4RL: Datasets for Deep Data-Driven Reinforcement Learning." arXiv:2004.07219.
10. Eschmann, Albani, Loianno. "Learning to Fly in Seconds." arXiv:2311.13081. See also "RAPTOR: A Foundation Policy for Quadrotor Control," arXiv:2509.11481, on one policy for many airframes.
11. Bauersfeld et al. "NeuroBEM: Hybrid Aerodynamic Quadrotor Model." arXiv:2106.08015.
12. Bosello et al. "Race Against the Machine: a Fully-annotated, Open-design Dataset of Autonomous and Piloted High-speed Flight." arXiv:2311.02667.
13. Pfeiffer, Scaramuzza. "Human-Piloted Drone Racing: Visual Processing and Control." arXiv:2103.04672. (People flying in a simulator as a subject of study.)
