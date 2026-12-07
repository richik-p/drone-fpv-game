/**
 * The coach for the guided first flight ("Basic Training").
 *
 * The flight itself is an ordinary mission (a few markers over the field, then
 * land on the pad) flown in the Easy assist. The coach watches the drone and
 * shows one instruction at a time, in the words of whatever the pilot is
 * holding: a keyboard, a gamepad or a radio.
 *
 * Pure logic: no DOM, no renderer. `update` is fed once per frame.
 */

export type CoachInput = 'keyboard' | 'gamepad' | 'radio';

export interface CoachState {
  armed: boolean;
  /** Sitting on the ground. */
  onGround: boolean;
  /** Height above the ground (m). */
  agl: number;
  /** The climb control is at rest, so the drone is holding its height. */
  holding: boolean;
  /** Markers flown through so far. */
  checkpointsDone: number;
  /** Angle from the nose to the next marker in degrees, positive to the right. Null when there is no marker. */
  bearing: number | null;
  /** The markers are done: the task is to go home and land. */
  returning: boolean;
  /** Distance over the ground to the launch pad (m). */
  padDistance: number;
  /** The drone was lost and the next one is not on the pad yet. */
  lost: boolean;
  complete: boolean;
}

export type CoachStepId = 'arm' | 'climb' | 'forward' | 'turn' | 'follow' | 'home' | 'land' | 'stop' | 'offpad' | 'lost' | 'done';

export interface CoachView {
  id: CoachStepId;
  /** Which of the main steps this is, from 1, and how many there are. */
  index: number;
  count: number;
  title: string;
  body: string;
  /** Controls to show: [what to press, what it does]. */
  keys: [string, string][];
}

/** Main steps, in the order they are learnt. Landing has three parts but counts as one. */
const ORDER: CoachStepId[] = ['arm', 'climb', 'forward', 'turn', 'follow', 'home'];
export const COACH_STEPS = ORDER.length;

/** Height that counts as "up" for the climb step (m). */
export const COACH_CLIMB_HEIGHT = 2;
/** How close the nose must come to the next marker for the turn step (deg). */
export const COACH_TURN_ANGLE = 15;
/** Landing counts inside this distance from the pad (m); the mission's own rule. */
export const COACH_PAD_RADIUS = 2.5;

interface Wording {
  title: string;
  body: Record<CoachInput, string>;
  keys: Record<CoachInput, [string, string][]>;
}

const TEXT: Record<CoachStepId, Wording> = {
  arm: {
    title: 'Start the motors',
    body: {
      keyboard: 'The drone is on its pad with the motors off.',
      gamepad: 'The drone is on its pad with the motors off. Leave the sticks alone.',
      radio: 'The drone is on its pad with the motors off. Throttle stick in the middle or lower.',
    },
    keys: {
      keyboard: [['Enter', 'start the motors']],
      gamepad: [['A', 'start the motors']],
      radio: [['Arm switch', 'start the motors']],
    },
  },
  climb: {
    title: 'Climb',
    body: {
      keyboard: 'Hold W to go up to about 3 metres. Then let go: the drone holds its height by itself.',
      gamepad: 'Push the left stick up to climb to about 3 metres. Then let it spring back: the drone holds its height by itself.',
      radio: 'Raise the throttle stick above the middle to climb to about 3 metres. Then put it back in the middle: the drone holds its height by itself.',
    },
    keys: {
      keyboard: [['W', 'up'], ['S', 'down']],
      gamepad: [['Left stick up', 'climb'], ['Left stick down', 'descend']],
      radio: [['Throttle above middle', 'climb'], ['Below middle', 'descend']],
    },
  },
  forward: {
    title: 'Fly forward',
    body: {
      keyboard: 'Hold the Up arrow and fly through the marker ahead. Let go to slow down; the Down arrow backs up.',
      gamepad: 'Push the right stick up and fly through the marker ahead. Let go to slow down.',
      radio: 'Push the right stick forward and fly through the marker ahead. Centre it to slow down.',
    },
    keys: {
      keyboard: [['Up arrow', 'forward'], ['Down arrow', 'back']],
      gamepad: [['Right stick up', 'forward'], ['Right stick down', 'back']],
      radio: [['Right stick forward', 'forward'], ['Right stick back', 'back']],
    },
  },
  turn: {
    title: 'Turn',
    body: {
      keyboard: 'The next marker is off to one side. Hold A or D until it is in front of you.',
      gamepad: 'The next marker is off to one side. Move the left stick left or right until it is in front of you.',
      radio: 'The next marker is off to one side. Move the left stick left or right until it is in front of you.',
    },
    keys: {
      keyboard: [['A', 'turn left'], ['D', 'turn right']],
      gamepad: [['Left stick left / right', 'turn']],
      radio: [['Left stick left / right', 'turn']],
    },
  },
  follow: {
    title: 'Follow the markers',
    body: {
      keyboard: 'Fly through each one. Left and Right arrows slide sideways without turning. Shift goes faster.',
      gamepad: 'Fly through each one. The right stick flies, the left stick turns and changes height.',
      radio: 'Fly through each one. The right stick flies, the left stick turns and changes height.',
    },
    keys: {
      keyboard: [['Arrows', 'fly'], ['A D', 'turn'], ['Shift', 'faster']],
      gamepad: [['Right stick', 'fly'], ['Left stick', 'turn, up, down']],
      radio: [['Right stick', 'fly'], ['Left stick', 'turn, up, down']],
    },
  },
  home: {
    title: 'Go home',
    body: {
      keyboard: 'Fly back to the pad you started from and stop above it.',
      gamepad: 'Fly back to the pad you started from and stop above it.',
      radio: 'Fly back to the pad you started from and stop above it.',
    },
    keys: { keyboard: [], gamepad: [], radio: [] },
  },
  land: {
    title: 'Land',
    body: {
      keyboard: 'You are over the pad. Hold S until the drone is on the ground.',
      gamepad: 'You are over the pad. Hold the left stick down until the drone is on the ground.',
      radio: 'You are over the pad. Hold the throttle stick below the middle until the drone is on the ground.',
    },
    keys: {
      keyboard: [['S', 'down']],
      gamepad: [['Left stick down', 'descend']],
      radio: [['Throttle below middle', 'descend']],
    },
  },
  stop: {
    title: 'Stop the motors',
    body: {
      keyboard: 'Down safely. Switch the motors off to finish.',
      gamepad: 'Down safely. Switch the motors off to finish.',
      radio: 'Down safely. Switch the motors off to finish.',
    },
    keys: {
      keyboard: [['Enter', 'stop the motors']],
      gamepad: [['A', 'stop the motors']],
      radio: [['Arm switch', 'stop the motors']],
    },
  },
  offpad: {
    title: 'Not on the pad',
    body: {
      keyboard: 'You are down, but beside the pad. Climb with W and move over the marked circle.',
      gamepad: 'You are down, but beside the pad. Climb and move over the marked circle.',
      radio: 'You are down, but beside the pad. Climb and move over the marked circle.',
    },
    keys: {
      keyboard: [['W', 'up']],
      gamepad: [['Left stick up', 'climb']],
      radio: [['Throttle above middle', 'climb']],
    },
  },
  lost: {
    title: 'That one is gone',
    body: {
      keyboard: 'It happens to everyone. The next drone is being put on the pad.',
      gamepad: 'It happens to everyone. The next drone is being put on the pad.',
      radio: 'It happens to everyone. The next drone is being put on the pad.',
    },
    keys: { keyboard: [], gamepad: [], radio: [] },
  },
  done: {
    title: 'Training complete',
    body: {
      keyboard: 'You took off, flew a circuit and landed. That is every operation in small.',
      gamepad: 'You took off, flew a circuit and landed. That is every operation in small.',
      radio: 'You took off, flew a circuit and landed. That is every operation in small.',
    },
    keys: { keyboard: [], gamepad: [], radio: [] },
  },
};

export class TutorialCoach {
  /** How far through ORDER the pilot has got. Only ever goes forward. */
  private reached = 0;
  private held = 0;
  private aimed = 0;
  private shown: CoachStepId = 'arm';
  /** Which way the next marker lies, for the turn step. */
  private side: 'left' | 'right' = 'right';

  /** The step on screen now. */
  get step(): CoachStepId {
    return this.shown;
  }

  /** Feed the coach the state of the flight. Returns true when the step on screen changed. */
  update(dt: number, s: CoachState): boolean {
    // ----- what has been learnt so far
    if (this.reached === 0 && s.armed) this.reached = 1;
    if (this.reached === 1) {
      // Up, and then hands off for a moment: the point of the step is that it stays there.
      if (s.armed && !s.onGround && s.agl >= COACH_CLIMB_HEIGHT && s.holding) this.held += dt;
      else this.held = 0;
      if (this.held > 0.5 || s.checkpointsDone > 0) this.reached = 2;
    }
    if (this.reached === 2 && s.checkpointsDone >= 1) this.reached = 3;
    if (this.reached === 3) {
      if (s.bearing !== null && Math.abs(s.bearing) <= COACH_TURN_ANGLE) this.aimed += dt;
      else this.aimed = 0;
      if (this.aimed > 0.4 || s.checkpointsDone >= 2) this.reached = 4;
    }
    if (s.returning && this.reached < 5) this.reached = 5;
    // Which way to turn. Not updated when the marker is nearly ahead or nearly behind, where the sign flickers.
    if (s.bearing !== null && Math.abs(s.bearing) > 10 && Math.abs(s.bearing) < 165) this.side = s.bearing > 0 ? 'right' : 'left';

    // ----- what to say now
    let next: CoachStepId = ORDER[this.reached]!;
    if (s.complete) next = 'done';
    else if (s.lost) next = 'lost';
    else if (!s.armed) {
      // Motors off. That is the end of the flight only on the pad at the end; anywhere else they need starting.
      next = 'arm';
    } else if (this.reached >= 5) {
      const over = s.padDistance <= COACH_PAD_RADIUS;
      if (s.onGround) next = over ? 'stop' : 'offpad';
      else next = over ? 'land' : 'home';
    } else if (s.onGround && this.reached >= 2) {
      // Back on the ground in the middle of the lesson: up again first.
      next = 'climb';
    }
    const changed = next !== this.shown;
    this.shown = next;
    return changed;
  }

  /** Words for the step on screen. `armSwitch` says the pilot arms with a switch rather than a button. */
  view(input: CoachInput, armSwitch = false): CoachView {
    const id = this.shown;
    const w = TEXT[id];
    let keys = w.keys[input];
    if ((id === 'arm' || id === 'stop') && input !== 'keyboard') {
      const what = id === 'arm' ? 'start the motors' : 'stop the motors';
      keys = [[armSwitch ? 'Arm switch' : input === 'gamepad' ? 'A' : 'Enter', what]];
    }
    const main = ORDER.indexOf(id);
    const index = id === 'done' ? COACH_STEPS : main >= 0 ? main + 1 : Math.min(COACH_STEPS, this.reached + 1);
    let title = w.title;
    if (id === 'arm' && this.reached > 0) title = 'Start the motors again';
    let body = w.body[input];
    if (id === 'turn') {
      const how = input === 'keyboard' ? `Hold ${this.side === 'left' ? 'A' : 'D'}` : `Push the left stick to the ${this.side}`;
      body = `The next marker is to your ${this.side}. ${how} until it is in front of you.`;
    }
    return { id, index, count: COACH_STEPS, title, body, keys };
  }
}
