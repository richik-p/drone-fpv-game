/**
 * The campaign over the Brackenfield map, as data: a guided first flight and
 * ten operations, in the order they open.
 *
 * Fiction only. The other side is never named, nobody is shown, and the things
 * to find and hit are vehicles, stores and aerials. Sentry posts are automatic.
 *
 * Positions come from the map generator by name, so a mission cannot drift
 * out of step with the buildings it is flown through.
 */

import type { Scenery } from '../sim/map';
import { MAIN_ROAD } from '../sim/warzone';
import type { BriefLine, CheckpointDef, MapShow, MissionDef, TargetDef, TargetKind } from './missionTypes';
import type { RadioLine, Speaker } from './radio';

const FIELD_LAUNCH = { x: 0, z: 40, heading: 0 };

// Who says a line of the briefing, and what it points at on the map. Plain strings are Ops.
const said = (who: Speaker) => (text: string, show?: MapShow): BriefLine => ({ who, text, show });
const O = said('ops');
const K = said('kestrel');
const B = said('bench');
const R = said('rook');
// A line on the radio.
const say = (who: Speaker, text: string): RadioLine => ({ who, text });

export function buildMissions(scenery: Scenery): MissionDef[] {
  const wz = scenery.warzone;
  const place = (name: string): { x: number; z: number; heading?: number } => {
    const p = wz.places[name];
    if (!p) throw new Error(`map has no place called ${name}`);
    return p;
  };
  /** A checkpoint in a named opening of a building, a little smaller than the hole. */
  const through = (name: string, shrink = 0.86): CheckpointDef => {
    const o = wz.openings.find((q) => q.name === name);
    if (!o) throw new Error(`map has no opening called ${name}`);
    return { x: o.x, z: o.z, agl: o.agl, radius: (Math.min(o.width, o.height) / 2) * shrink };
  };
  const target = (id: string, kind: TargetKind, label: string, spot: string): TargetDef => {
    const p = place(spot);
    return { id, kind, label, x: p.x, z: p.z, heading: p.heading ?? 0 };
  };
  const at = (spot: string): { x: number; z: number } => ({ x: place(spot).x, z: place(spot).z });
  /** A wide marker in the open, `metres` past opening `to` on the line from opening `from`: where to line up, or where to come out. */
  const beyond = (from: string, to: string, metres: number, agl: number, radius: number): CheckpointDef => {
    const a = through(from);
    const b = through(to);
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: b.x + ((b.x - a.x) / l) * metres, z: b.z + ((b.z - a.z) / l) * metres, agl, radius };
  };
  const launchAt = (spot: string): { x: number; z: number; heading: number } => ({ x: place(spot).x, z: place(spot).z, heading: place(spot).heading ?? 0 });
  // The pads an operation may offer besides its own.
  const FIELD = { name: 'The field', ...FIELD_LAUNCH };
  const SOUTH = { name: 'The tree line, south of the village', ...launchAt('op.southLaunch') };
  const WEST = { name: 'West of the village', ...launchAt('op.westLaunch') };
  const SHED = { name: 'The shed by the field', ...launchAt('op.shedLaunch') };

  // The convoy drives the main road westward from the east edge of the map to the road block.
  const stop = place('convoyStop');
  const convoyRoad: [number, number][] = [...MAIN_ROAD.slice(6, 12)].reverse();
  convoyRoad.push([stop.x, stop.z]);
  const [e0x, e0z] = MAIN_ROAD[11]!;
  const [e1x, e1z] = MAIN_ROAD[12]!;
  const el = Math.hypot(e1x - e0x, e1z - e0z);
  const convoy = (id: string, kind: TargetKind, label: string, back: number): TargetDef => {
    // Each vehicle starts further back along the road than the one in front.
    const sx = e0x + ((e1x - e0x) / el) * back;
    const sz = e0z + ((e1z - e0z) / el) * back;
    const points: [number, number][] = back > 0 ? [[sx, sz], ...convoyRoad] : convoyRoad;
    return { id, kind, label, x: sx, z: sz, heading: Math.PI / 2, path: { points, speed: 9, loop: false } };
  };

  return [
    {
      id: 'basic',
      act: 1,
      radio: {
        stages: [say('ops', 'Motors on, climb, and through the first marker. It is straight ahead.'), say('ops', 'That is the loop. Bring her home and put her on the pad.')],
        won: [say('bench', 'And down. That is a first flight.')],
      },
      title: 'Basic Training',
      tutorial: true,
      summary: 'Your first flight: take off, fly a short loop round the field, and land.',
      briefing: [
        'This is your first flight. The drone holds its own height and keeps itself level, so you only steer it.',
        O('Start the motors, climb, and fly through the first marker. It is straight ahead of you.', 'route'),
        'Then turn and follow the markers round the field. Each one shows the way to the next.',
        O('Come back to the pad and land on it. Prompts on the screen tell you which control to use.', 'launch'),
      ],
      launch: FIELD_LAUNCH,
      launchName: 'The field',
      drones: 5,
      timeLimit: 600,
      parTime: 120,
      targets: [],
      stages: [
        {
          type: 'route',
          text: 'Fly through the markers',
          // Straight ahead first; the second is a quarter turn to the right; then round and back toward the pad.
          checkpoints: [
            { x: 0, z: 10, agl: 3, radius: 6 },
            { x: 34, z: 6, agl: 3.5, radius: 6.5 },
            { x: 52, z: 36, agl: 4, radius: 7 },
            { x: 34, z: 66, agl: 4, radius: 7 },
            { x: 6, z: 62, agl: 3.5, radius: 6.5 },
          ],
        },
        { type: 'return', text: 'Go back to the pad and land on it' },
      ],
      jammers: [],
      lookouts: [],
      // Five markers, home, and five drones in hand come to 1750. A clean flight in the Easy assist (x0.75) still earns three stars however slow it is.
      stars: [1000, 1300],
    },
    {
      id: 'first-light',
      act: 1,
      radio: {
        stages: [say('ops', 'Follow the markers out along the road. The road block is north of you.'), say('ops', 'There they are: two trucks on the verge. Hold the middle of the picture on each.'), say('ops', 'Both marked. Bring her home.')],
        won: [say('kestrel', 'The road block is on the map, and nobody saw a thing.')],
      },
      title: 'First Light',
      summary: 'Scout the road block north of the field and mark what is parked there.',
      briefing: [
        'A road block has gone up on the road north of our field. Go and look at it.',
        O('Follow the markers out along the road and through the gap in the barriers.', 'route'),
        O('Two trucks are parked on the verge. Put the centre of the picture on each one and hold it there until it is marked. You must be within 70 metres with a clear view.', 'targets'),
        'Then bring the drone home and land on the pad.',
        B('You have three drones. Lose one and the next lifts from the pad.'),
      ],
      launch: FIELD_LAUNCH,
      launchName: 'The field',
      launches: [WEST],
      drones: 3,
      timeLimit: 300,
      parTime: 110,
      targets: [target('truck-a', 'truck', 'Truck', 'op.truckA'), target('truck-b', 'truck', 'Truck', 'op.truckB')],
      stages: [
        {
          type: 'route',
          text: 'Follow the markers to the road block',
          checkpoints: [{ x: 0, z: -40, agl: 5, radius: 7 }, { x: 10, z: -150, agl: 5, radius: 7 }, { x: -24, z: -172, agl: 4, radius: 5 }, through('checkpoint.lane')],
        },
        { type: 'tag', text: 'Mark both trucks', targets: ['truck-a', 'truck-b'] },
        { type: 'return', text: 'Return to the pad and land' },
      ],
      jammers: [],
      lookouts: [],
      stars: [1150, 1600],
    },
    {
      id: 'open-house',
      act: 1,
      radio: {
        stages: [say('ops', 'Straight through the shed. Both ends are open.'), say('ops', 'Out the far door. Now set her down in the circle on the track.')],
        checkpoint: [say('rook', 'Through. Told you it was wide.'), say('rook', 'Mind the truck on the track.'), say('rook', 'In one door, out the other.'), say('kestrel', 'I lost you inside. That is the idea.')],
        won: [say('rook', 'Indoors and out again. You will want that later.')],
      },
      title: 'Open House',
      summary: 'Fly through the open shed by the field, up the track, and through the warehouse.',
      briefing: [
        R('Buildings are not only in the way. Many of them can be flown through, and later that will keep the drone out of sight.'),
        'You start in front of the steel shed beside the field. Both ends are open. Fly straight through it.',
        'Follow the markers north up the dirt track to the village. A truck is parked on the track: stay above it.',
        'Line up on the east door of the warehouse, fly in, down the middle and out of the west door. The doors are wide. Take it slowly.',
        O('Then land in the circle on the track south of the warehouse. You flew over it on the way in. Nothing here is guarded and the clock is generous.', 'drops'),
      ],
      launch: launchAt('op.shedLaunch'),
      launchName: SHED.name,
      drones: 3,
      timeLimit: 420,
      parTime: 120,
      targets: [],
      stages: [
        {
          type: 'route',
          text: 'Fly through the shed and the warehouse',
          checkpoints: [
            through('shed.south', 0.95),
            through('shed.north', 0.95),
            { x: -146, z: -40, agl: 5, radius: 6 },
            { x: -140, z: -84, agl: 5, radius: 6 },
            { x: -130, z: -152, agl: 5, radius: 6 },
            beyond('warehouse.west', 'warehouse.east', 13, 2.8, 5),
            through('warehouse.east', 1),
            through('warehouse.lane', 1),
            through('warehouse.west', 1),
            beyond('warehouse.east', 'warehouse.west', 12, 3, 5),
          ],
        },
        { type: 'deliver', text: 'Land in the circle on the track', drops: [{ ...at('op.trackDrop'), radius: 3.5, label: 'Track' }] },
      ],
      jammers: [],
      lookouts: [],
      stars: [1350, 1850],
    },
    {
      id: 'eyes-on',
      act: 1,
      radio: {
        stages: [say('ops', 'Four things to find. Some only show through a doorway.'), say('ops', 'All four. Come home.')],
        marked: [say('ops', 'That is one of them.'), say('kestrel', 'I see it now too. Marked.'), say('ops', 'Good. Keep looking.'), say('rook', 'Found the angle. Nice.')],
        won: [say('ops', 'Four for four. That is the village on the map.')],
      },
      title: 'Eyes On',
      summary: 'Find four things hidden around the ruined village.',
      briefing: [
        'You launch from the tree line south of the village.',
        O('Four things need marking: a stack of stores inside the warehouse, a dish aerial behind the big block, a fuel truck at the filling station and a mast near the water tower.', 'targets'),
        'Some can only be seen through a doorway or a hole in a wall. Find the angle.',
        K('Mind the wires along the north side of the street.'),
        'Come back and land when all four are marked.',
      ],
      launch: launchAt('op.southLaunch'),
      launchName: SOUTH.name,
      launches: [WEST],
      drones: 3,
      timeLimit: 360,
      parTime: 150,
      targets: [
        target('stores', 'crate', 'Stores', 'op.wareCrate'),
        target('dish', 'dish', 'Dish', 'op.blockDish'),
        target('fuel', 'fuel', 'Fuel truck', 'op.stationFuel'),
        target('mast', 'mast', 'Mast', 'op.towerMast'),
      ],
      stages: [
        { type: 'tag', text: 'Mark the four targets', targets: ['stores', 'dish', 'fuel', 'mast'] },
        { type: 'return', text: 'Return to the launch point and land' },
      ],
      jammers: [],
      lookouts: [],
      stars: [1250, 1700],
    },
    {
      id: 'courier',
      act: 2,
      radio: {
        stages: [say('ops', 'Farm first, then the dump in the woods. Land in the circle and stop.'), say('ops', 'Both parties have their supplies. Home.')],
        delivered: [say('ops', 'The farm has it. Now the dump.'), say('ops', 'The dump has theirs.')],
        spotted: [say('kestrel', 'The post at the silos has you. Drop behind the barn.'), say('kestrel', 'Silos post is on you. Get low.')],
        won: [say('bench', 'Two loads out, one drone back. That is how I like it.')],
      },
      title: 'Courier',
      summary: 'Carry supplies to the farm and to the dump in the woods, past a sentry post.',
      briefing: [
        'Two parties are waiting for supplies. Land inside each marked circle and stop; the load comes off by itself. Then take off again.',
        O('First the farm beside the silos, then the dump in the woods to the south-east.', 'drops'),
        K('A sentry post by the silos covers the farm. If it can see the drone for long, it shoots it down. The bar at the top fills while it can see you.', 'sentries'),
        K('Buildings and trees hide you. Stay low and keep something between you and the post. Crossing open ground fast also helps.'),
        B('There is a breeze from the west. Watch the smoke.'),
      ],
      launch: FIELD_LAUNCH,
      launchName: 'The field',
      // (Not the tree line south of the village: the post at the silos looks straight at it.)
      launches: [SHED],
      drones: 3,
      timeLimit: 420,
      parTime: 170,
      wind: { speed: 4, heading: 0, gust: 0.35 },
      targets: [],
      stages: [
        {
          type: 'deliver',
          text: 'Land in each drop circle',
          drops: [
            { ...at('op.farmDrop'), radius: 3, label: 'Farm' },
            { ...at('op.campDrop'), radius: 3, label: 'Dump' },
          ],
        },
        { type: 'return', text: 'Return to the pad and land' },
      ],
      jammers: [],
      lookouts: [{ ...at('op.farmWatch'), height: 9, range: 150 }],
      stars: [1350, 1900],
    },
    {
      id: 'stock-take',
      act: 2,
      radio: {
        stages: [say('ops', 'Three things under cover. Find the opening each one shows through.'), say('ops', 'All three. Now the water tower: come at it from the north.')],
        spotted: [say('kestrel', 'Crossroads post has you. Hug the wall.'), say('kestrel', 'You are in its street. Round the back.')],
        won: [say('ops', 'Between the legs of the tower. Showing off, but it counts.')],
      },
      title: 'Stock Take',
      summary: 'Three things are kept indoors in the village. Find the doorway each can be seen through, or go in.',
      briefing: [
        O('Three things are kept under cover in the village: a staff car in the middle lock-up of the garages, stores on the ground floor of the big block west of its archway, and a fuel bowser inside the warehouse.', 'targets'),
        'Each shows only through a doorway, a window or a hole in a roof, or from inside. Find the opening, hold the camera on the target, and mark all three.',
        K('A sentry post at the crossroads watches the street. Its reach is drawn on the map. It cannot see the back of the garages or the far side of the block if you keep close to the wall.', 'sentries'),
        R('Hovering in front of a doorway is the whole job. Go slowly near walls.'),
        O('To finish, set the drone down between the legs of the water tower north of the village. The tower is just outside the reach of the post: come at it from the north. Three drones.', 'drops'),
      ],
      launch: launchAt('op.westLaunch'),
      launchName: WEST.name,
      launches: [SOUTH],
      drones: 3,
      timeLimit: 420,
      parTime: 170,
      targets: [
        target('car', 'car', 'Staff car', 'op.garageCar'),
        target('stores', 'crate', 'Stores', 'op.blockStores'),
        target('bowser', 'fuel', 'Bowser', 'op.wareBowser'),
      ],
      stages: [
        { type: 'tag', text: 'Mark the three things kept indoors', targets: ['car', 'stores', 'bowser'] },
        { type: 'deliver', text: 'Land between the legs of the water tower', drops: [{ ...at('op.towerDrop'), radius: 1.6, label: 'Water tower' }] },
      ],
      jammers: [],
      lookouts: [{ ...at('op.crossWatch'), height: 10, range: 90 }],
      stars: [1500, 2100],
    },
    {
      id: 'needle',
      act: 2,
      radio: {
        stages: [say('ops', 'Clock is running. Garage first: in the front, out the back.'), say('ops', 'Through the lot. The circle is beyond the road block.')],
        weak: [say('kestrel', 'That is the jammer by the crossroads. Keep moving and it cannot hold you.')],
        checkpoint: [say('rook', 'Tidy.'), say('rook', 'Keep it flowing.'), say('rook', 'Do not look at the walls. Look at the gap.'), say('kestrel', 'I cannot follow you in there. Good.')],
        won: [say('rook', 'I have never done that run clean. Do not tell anyone.')],
      },
      title: 'Threading the Needle',
      summary: 'A timed run through the ruins: garage, filling station, archway, water tower, warehouse.',
      briefing: [
        'The only way across the village unseen is through it. Every marker on this run sits in a doorway, an archway or under a roof.',
        'In order: in the front of the middle garage and out the back; under the filling-station canopy between the pumps; through the archway in the big block; between the legs of the water tower; in one end of the warehouse and out the other; then through the gap in the road block.',
        K('A jammer stands by the crossroads. The picture breaks up near it. Do not hang about there: a few seconds beside it and the link is gone.', 'jammers'),
        O('Land in the circle beyond the road block to finish.', 'drops'),
        'The clock matters on this one.',
      ],
      launch: launchAt('op.westLaunch'),
      launchName: WEST.name,
      drones: 4,
      timeLimit: 240,
      parTime: 95,
      targets: [],
      stages: [
        {
          type: 'route',
          text: 'Fly the markers through the ruins',
          checkpoints: [
            through('garages.bay2'),
            through('garages.through'),
            through('station.canopy'),
            through('block.arch-south'),
            through('block.arch'),
            through('block.arch-north'),
            through('tower.legs'),
            through('warehouse.west'),
            through('warehouse.lane'),
            through('warehouse.east'),
            through('checkpoint.lane'),
          ],
        },
        { type: 'deliver', text: 'Land in the circle beyond the road block', drops: [{ ...at('op.extract'), radius: 3.5, label: 'Finish' }] },
      ],
      jammers: [{ ...at('op.crossJammer'), radius: 55 }],
      lookouts: [],
      stars: [1500, 2100],
    },
    {
      id: 'blackout',
      act: 3,
      radio: {
        stages: [say('ops', 'Three to put out. Each one costs a drone.')],
        won: [say('ops', 'All three are out. Their jammer is off the air.')],
      },
      title: 'Blackout',
      summary: 'Knock out a jammer mast, a dish and a fuel truck. Each hit costs a drone.',
      briefing: [
        O('Three things are to be destroyed: the mast by the water tower, the dish behind the big block, and the fuel truck at the road block.', 'targets'),
        'There is one way to do it: fly the drone into the target. It does not come back, and the next one lifts from the launch point.',
        K('The mast is a jammer. The picture gets worse the closer you get, so line up from a distance and commit.', 'jammers'),
        K('Two sentry posts watch the village: one at the crossroads, one at the road block. Use the buildings.', 'sentries'),
        B('Five drones. Three targets.'),
      ],
      launch: launchAt('op.southLaunch'),
      launchName: SOUTH.name,
      launches: [WEST, FIELD],
      drones: 5,
      timeLimit: 360,
      parTime: 140,
      targets: [
        target('mast', 'mast', 'Jammer mast', 'op.towerMast'),
        target('dish', 'dish', 'Dish', 'op.blockDish'),
        target('fuel', 'fuel', 'Fuel truck', 'op.cpFuel'),
      ],
      stages: [{ type: 'strike', text: 'Destroy the three targets', targets: ['mast', 'dish', 'fuel'] }],
      jammers: [{ ...at('op.towerMast'), radius: 75 }],
      lookouts: [
        { ...at('op.crossWatch'), height: 10, range: 150 },
        { ...at('op.cpWatch'), height: 9, range: 140 },
      ],
      stars: [1650, 2300],
    },
    {
      id: 'inside-job',
      act: 3,
      radio: {
        stages: [say('ops', 'Three indoors. The only way to them is in.')],
        won: [say('ops', 'All three. Nothing left under cover.')],
      },
      title: 'Inside Job',
      summary: 'Three targets are parked inside buildings. The only way to hit them is to fly in.',
      briefing: [
        O('Three things have been moved indoors: a fuel bowser in the warehouse, a staff car inside the archway of the big block, and stores at the back of the right-hand lock-up in the garages.', 'targets'),
        'Each has to be hit, and that means flying in: through a door, along the archway, or down through a hole in the roof. The warehouse and the lock-up both have one. Hitting the wall beside a target does not count.',
        K('Two sentry posts, at the crossroads and at the road block, cover the street and the east end of the warehouse.', 'sentries'),
        K('Every building has a side they cannot see: the south door of the warehouse, the north end of the archway, the back of the garages. The quick way in from the street is open too, if you are fast.'),
        B('Five drones. Three targets.'),
      ],
      launch: launchAt('op.southLaunch'),
      launchName: SOUTH.name,
      launches: [WEST],
      drones: 5,
      timeLimit: 360,
      parTime: 150,
      targets: [
        target('bowser', 'fuel', 'Bowser', 'op.wareBowser'),
        target('car', 'car', 'Staff car', 'op.archCar'),
        target('stores', 'crate', 'Stores', 'op.garageStores'),
      ],
      stages: [{ type: 'strike', text: 'Destroy the three targets indoors', targets: ['bowser', 'car', 'stores'] }],
      jammers: [],
      lookouts: [
        { ...at('op.crossWatch'), height: 10, range: 150 },
        { ...at('op.cpWatch'), height: 9, range: 140 },
      ],
      stars: [1700, 2350],
    },
    {
      id: 'roadblock',
      act: 3,
      radio: {
        stages: [say('ops', 'The convoy is on the road from the east. Meet it before the road block.')],
        won: [say('ops', 'The road is blocked. Nothing got through.')],
      },
      title: 'Convoy',
      summary: 'Four vehicles are coming down the road from the east. Stop them before the road block.',
      briefing: [
        O('A convoy has entered the valley from the east: three trucks and a fuel tanker, heading for the road block.', 'targets'),
        'Meet it on the open road north-east of the field. A moving target has to be led: aim where it is going, not where it is.',
        R('Coming in from behind along the road is easier than from the side.'),
        K('The sentry post at the road block covers the last stretch. The further east you catch them, the better.', 'sentries'),
        B('Six drones. A breeze from the south-west.'),
      ],
      launch: FIELD_LAUNCH,
      launchName: 'The field',
      drones: 6,
      timeLimit: 170,
      parTime: 85,
      wind: { speed: 3, heading: -0.7, gust: 0.3 },
      targets: [convoy('lead', 'truck', 'Lead truck', 0), convoy('tanker', 'fuel', 'Tanker', 26), convoy('truck-2', 'truck', 'Truck', 52), convoy('truck-3', 'truck', 'Rear truck', 78)],
      stages: [{ type: 'strike', text: 'Stop the convoy', targets: ['lead', 'tanker', 'truck-2', 'truck-3'] }],
      jammers: [],
      lookouts: [{ ...at('op.cpWatch'), height: 9, range: 150 }],
      stars: [1850, 2600],
    },
    {
      id: 'long-reach',
      act: 3,
      radio: {
        stages: [say('ops', 'Low through the woods, along the markers. It is a long way out.'), say('ops', 'You are there. Mark the dish and the stores first.'), say('ops', 'Position recorded. Now the fuel truck and the mast.')],
        weak: [say('bench', 'You are a long way from me. Expect the picture to thin.'), say('kestrel', 'That is their jammer. Do not sit in it.')],
        won: [say('ops', 'The dump is finished. Come home, the kettle is on.')],
      },
      title: 'Long Reach',
      summary: 'Go in low through the woods, find the hidden dump, mark it, then finish it.',
      briefing: [
        'The dump in the woods to the south-east is where the convoy was going. It is guarded and jammed.',
        B('Go in low between the trees along the marked line. It is a long way out: expect the picture to weaken with distance.', 'route'),
        O('Mark the dish and the stores first, so the position is recorded.', 'targets'),
        'Then destroy the fuel truck and the jammer mast.',
        K('One sentry post, on the far side of the clearing. Four drones.', 'sentries'),
      ],
      launch: { x: 0, z: 40, heading: -1.9 },
      launchName: 'The field',
      drones: 4,
      timeLimit: 420,
      parTime: 170,
      sky: 'golden',
      targets: [
        target('dish', 'dish', 'Dish', 'op.campDish'),
        target('stores', 'crate', 'Stores', 'op.campCrate'),
        target('fuel', 'fuel', 'Fuel truck', 'op.campFuel'),
        target('mast', 'mast', 'Jammer mast', 'op.campMast'),
      ],
      stages: [
        {
          type: 'route',
          text: 'Go in low through the woods',
          checkpoints: [
            { x: 120, z: 72, agl: 4, radius: 8 },
            { x: 236, z: 118, agl: 5, radius: 8 },
            { x: 318, z: 148, agl: 5, radius: 7 },
          ],
        },
        { type: 'tag', text: 'Mark the dish and the stores', targets: ['dish', 'stores'] },
        { type: 'strike', text: 'Destroy the fuel truck and the mast', targets: ['fuel', 'mast'] },
      ],
      jammers: [{ ...at('op.campMast'), radius: 70 }],
      lookouts: [{ ...at('op.campWatch'), height: 9, range: 120 }],
      stars: [1750, 2450],
    },
  ];
}
