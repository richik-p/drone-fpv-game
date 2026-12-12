# Sticktime's aircraft in MuJoCo

This folder is for someone who wants to **train a control policy** on flights
recorded in the game. It holds a small Python package, `sticktime`, that

- builds the game's aircraft in [MuJoCo](https://mujoco.org) from a file of
  numbers the export writes, and proves it flies the same as the game;
- reads the learning tables the export writes (`npm run export -- --learn`);
- uses recorded flights in MuJoCo three ways: as states to start from, as
  paths to follow on a different aircraft, and as (observation, action)
  pairs for imitation;
- gives a Gymnasium environment in which a policy commands **collective
  thrust and body rates**, the same command the flights are written in.

Read the two limits first.

**It is simulator data.** Every number comes from the game's flight model,
whose aircraft are estimates of typical ones, not measurements. Nothing here
says how a real drone flies. `specs/policy-training-plan.md` says what would.

**Contact is MuJoCo's, not the game's.** In free air the two agree to many
decimal places. On touching the ground or a wall they part: the game has its
own crash rules, MuJoCo has contact forces.

## Set up

Python 3.10 or later.

```bash
pip install -r python/requirements.txt
```

That is NumPy, MuJoCo and Gymnasium. Nothing here needs a GPU, and nothing
needs PyTorch; the tables are plain NumPy arrays.

## Try it without any pilots' data

```bash
npm run learn:demo
```

writes `dataset-demo/` (ignored by git):

- `parity/`: seventeen reference flights from the game's own simulator, every
  tick in double precision. Stick scripts in rate mode on four aircraft: steps,
  doublets, a sprint to 38 m/s, a flip, a punch-out and drop, a long climb that
  sags the battery, a steady wind.
- `learn/`: a small learning dataset in exactly the layout the real export
  writes, from five flights flown by a script. **Not pilots' data.**

Then, from the repository's top folder:

```bash
export PYTHONPATH=python
python -m sticktime.parity dataset-demo/parity
python -m sticktime.replay dataset-demo/learn
python -m sticktime.track dataset-demo/learn --mass 1.2 --thrust 0.9
python -m sticktime.pack dataset-demo/learn --out dataset-demo/pack.npz
python -m pytest python/tests
```

`npm run learn:check` runs the demo, the parity check and the tests in one go.

## With pilots' flights

```bash
npm run export -- --learn
```

writes `dataset/learn/` beside the other tables (the export and its secret key
are described in the main README). Every command above then takes
`dataset/learn` in place of `dataset-demo/learn`. The folder holds pilots'
flight data: keep it, and anything made from it, out of the repository.

## What each tool is for

### `parity`: is the MuJoCo aircraft the game's aircraft?

Each reference flight is flown three ways from the same start.

| | What is given | Agreement with the game |
| --- | --- | --- |
| motors | the same motor commands, tick for tick | within 0.00000002 m over every flight |
| command | the same rate and throttle commands, through this package's copy of the inner loop | the same |
| plain | as `command`, with thrust = k w² behind a motor lag and no aerodynamics | 2 to 5 cm after one second near a hover; 10 to 15 m after two seconds in a sprint |

So the MuJoCo model *is* the game's flight model, to the limit of floating
point, including the random buffeting in a wake (the random numbers are the
game's, in the game's order). And the last row says what the aerodynamics are
worth: a model built from mass, inertia and a thrust constant alone is the
same aircraft only at low speed.

Figures from `npm run learn:check` on 2026-12-12; the check fails if the first
two rows exceed a tenth of a millimetre.

### `replay`: how long do recorded commands stay on the recorded path?

Put MuJoCo in a recorded state, give it the recorded commands and nothing
else, and measure the distance from the recorded path.

| | after 0.5 s | after 1 s | after 2 s |
| --- | --- | --- | --- |
| the recorded aircraft, tables at 1000 rows a second | under 0.1 mm | under 0.1 mm | 0.1 mm |
| the recorded aircraft, tables at 100 rows a second | 6 mm | 2 cm | 11 cm |
| 5 % heavier | 5 cm | 19 cm | 67 cm |

(Medians over the demo flights.) This is why recorded commands are never
"played back" on another aircraft: the commands of a flight fit the aircraft
that flew it and no other.

### `track`: the commands another aircraft would have needed

A recorded *path* fits any aircraft able to fly it. `track` follows each
recorded path in MuJoCo with a tracking controller, on an aircraft whose mass,
thrust, drag and motor lag you may scale, and writes what that aircraft did
and the thrust and body rates it was given. On the demo flights:

| aircraft | distance from the recorded path (median, 95th percentile) |
| --- | --- |
| as recorded | 7 cm, 15 cm |
| 20 % heavier, 10 % less thrust, 30 % more drag, motors 50 % slower | 9 cm, 20 cm; more than a metre off for 0.6 s in 463 s |

The output is a second dataset whose commands are right for the aircraft you
chose. They are a controller's commands along a pilot's path, not the pilot's
commands; the README it writes says so.

### `env`: a place to train

```python
from sticktime import env
from sticktime.dataset import Dataset

ds = Dataset("dataset/learn")
flights = ds.flights(task="basic")
e = env.from_flight(flights[0], start_states=True, flights=flights)
obs, info = e.reset(seed=0)
obs, reward, terminated, truncated, info = e.step(e.action_space.sample())
```

- The task is the recorded flight's own: its points to fly through, its
  ground, its solid things.
- An action is four numbers in -1..1: thrust from nothing to all the rotors
  give at rest, and a turn rate about each body axis up to the aircraft's
  limit. The game's inner loop turns them into motor commands, as it turned
  the pilot's sticks into them.
- With `start_states=True` episodes begin in states pilots reached, at the
  point of the course they were then flying to, instead of always on the pad.
- `randomize={"mass": (0.9, 1.1), "thrust": (0.9, 1.1), "drag": (0.7, 1.3)}`
  varies the aircraft between episodes.
- About 1500 control steps a second on one core at 100 steps a second of
  flight: fifteen times real time. Plain Python around MuJoCo; no batching.

### `pack`: flights as (observation, action) arrays

Flat arrays in the layout the D4RL datasets use (`observations`, `actions`,
`next_observations`, `rewards`, `terminals`, `timeouts`), in one `.npz`.
Observations and actions are made by the same functions the environment uses,
so a policy fitted to the file can be put straight into the environment.
`--skilled` keeps only flights in rate mode on a gamepad or a radio.

## The files the export writes

`learn/README.md` in any export describes them in full. In short:

- `flights/<id>.npy`: one table per flight. World east-north-up, body
  forward-left-up, quaternion scalar first. The command is in
  `act_thrust, act_wx, act_wy, act_wz`, and belongs to the tick that **ended**
  at its row: the command that follows a row's state is in the next row.
- `aircraft/<code>.json`: mass, inertia, rotor positions and spins, thrust and
  torque constants, motor lag, drag, battery, and the inner loop's gains and
  mixer. Everything `sticktime` knows about the aircraft comes from this file.
- `tasks/<name>.json` and `.terrain.npy`: the start, the points to fly to, the
  solid boxes and capsules, and the ground as a grid.
- `episodes.csv`: the stretches of unbroken flight in each table, and how
  each ended.

Strike stages are in none of it.

## What is not here

- **No training run.** The environment, the pack and the relabelled data are
  the ingredients; nobody has yet trained a policy on pilots' flights and
  measured whether it helped. That is the next step of the plan.
- **No real aircraft.** See the first limit above.
- **No sensor model.** The observation is the true state.
- **Lessons have no per-row goal.** For operations each row says what the
  pilot was flying to; for flight-school lessons the task file lists the gates
  and pads but the tables do not say which was next.
- **No pictures.** State only, as the owner chose.
