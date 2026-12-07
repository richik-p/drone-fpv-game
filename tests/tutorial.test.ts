/** The coach of the guided first flight: which instruction is on screen when. */
import { describe, expect, it } from 'vitest';
import { COACH_STEPS, TutorialCoach, type CoachState } from '../src/game/tutorial';

const base: CoachState = {
  armed: false,
  onGround: true,
  agl: 0.05,
  holding: true,
  checkpointsDone: 0,
  bearing: 0,
  returning: false,
  padDistance: 0,
  lost: false,
  complete: false,
};

function feed(c: TutorialCoach, s: Partial<CoachState>, seconds = 0.1): string {
  const state = { ...base, ...s };
  for (let t = 0; t < seconds; t += 0.02) c.update(0.02, state);
  return c.step;
}

describe('tutorial coach', () => {
  it('walks a clean first flight through every step in order', () => {
    const c = new TutorialCoach();
    expect(feed(c, {})).toBe('arm');
    expect(feed(c, { armed: true })).toBe('climb');
    // Climbing with the key held is not enough: it must be let go at height.
    expect(feed(c, { armed: true, onGround: false, agl: 3, holding: false }, 2)).toBe('climb');
    expect(feed(c, { armed: true, onGround: false, agl: 3, holding: true }, 1)).toBe('forward');
    // Marker 1 flown; the next is 80 degrees to the right.
    expect(feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 80 })).toBe('turn');
    expect(feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 30 }, 1)).toBe('turn');
    expect(feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 6 }, 1)).toBe('follow');
    expect(feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 3, bearing: -40 })).toBe('follow');
    // Markers done.
    const home = { armed: true, onGround: false, agl: 3, checkpointsDone: 5, bearing: null, returning: true };
    expect(feed(c, { ...home, padDistance: 30 })).toBe('home');
    expect(feed(c, { ...home, padDistance: 1.5 })).toBe('land');
    expect(feed(c, { ...home, padDistance: 1.5, onGround: true, agl: 0.05 })).toBe('stop');
    expect(feed(c, { ...home, padDistance: 1.5, onGround: true, agl: 0.05, armed: false, complete: true })).toBe('done');
  });

  it('counts the steps for the progress line', () => {
    const c = new TutorialCoach();
    feed(c, {});
    expect(c.view('keyboard')).toMatchObject({ index: 1, count: COACH_STEPS });
    feed(c, { armed: true });
    expect(c.view('keyboard').index).toBe(2);
    feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 5, returning: true, padDistance: 1, bearing: null });
    expect(c.view('keyboard')).toMatchObject({ id: 'land', index: COACH_STEPS });
  });

  it('speaks in the words of the control in use', () => {
    const c = new TutorialCoach();
    feed(c, {});
    expect(c.view('keyboard').keys[0]![0]).toBe('Enter');
    expect(c.view('gamepad').keys[0]![0]).toBe('A');
    expect(c.view('radio', true).keys[0]![0]).toBe('Arm switch');
    expect(c.view('radio', false).keys[0]![0]).toBe('Enter');
    feed(c, { armed: true });
    expect(c.view('keyboard').body).toMatch(/Hold W/);
    expect(c.view('gamepad').body).toMatch(/left stick up/i);
    expect(c.view('radio').body).toMatch(/throttle stick above the middle/i);
  });

  it('says which way to turn', () => {
    const c = new TutorialCoach();
    feed(c, { armed: true });
    feed(c, { armed: true, onGround: false, agl: 3 }, 1);
    feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 80 });
    expect(c.view('keyboard').body).toMatch(/to your right\. Hold D/);
    expect(c.view('gamepad').body).toMatch(/left stick to the right/);
    feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: -120 });
    expect(c.view('keyboard').body).toMatch(/to your left\. Hold A/);
    // Almost straight behind: the side must not flip back and forth.
    feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 178 });
    expect(c.view('keyboard').body).toMatch(/to your left/);
  });

  it('skips ahead if the pilot is quicker than the lesson', () => {
    const c = new TutorialCoach();
    // Armed, shot up and through two markers without ever pausing.
    expect(feed(c, { armed: true, onGround: false, agl: 4, holding: false, checkpointsDone: 2, bearing: 50 })).toBe('follow');
  });

  it('asks for a climb again after a touch-down in the middle of the lesson', () => {
    const c = new TutorialCoach();
    feed(c, { armed: true });
    feed(c, { armed: true, onGround: false, agl: 3 }, 1);
    feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 70 });
    expect(feed(c, { armed: true, onGround: true, agl: 0.05, checkpointsDone: 1, bearing: 70 })).toBe('climb');
    expect(feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 1, bearing: 70 })).toBe('turn');
  });

  it('handles a lost drone and the restart on the pad', () => {
    const c = new TutorialCoach();
    feed(c, { armed: true });
    feed(c, { armed: true, onGround: false, agl: 3 }, 1);
    feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 2, bearing: 5 }, 1);
    expect(feed(c, { armed: false, lost: true, checkpointsDone: 2 })).toBe('lost');
    // New drone on the pad: motors first, then up, then on with the markers. Nothing is taught twice.
    expect(feed(c, { armed: false, checkpointsDone: 2 })).toBe('arm');
    expect(c.view('keyboard').title).toBe('Start the motors again');
    expect(feed(c, { armed: true, checkpointsDone: 2 })).toBe('climb');
    expect(feed(c, { armed: true, onGround: false, agl: 3, checkpointsDone: 2, bearing: 40 })).toBe('follow');
  });

  it('says so when the landing is beside the pad', () => {
    const c = new TutorialCoach();
    const home = { armed: true, checkpointsDone: 5, bearing: null, returning: true };
    expect(feed(c, { ...home, onGround: true, agl: 0.05, padDistance: 6 })).toBe('offpad');
    // Motors switched off out there: they need starting again.
    expect(feed(c, { ...home, armed: false, onGround: true, agl: 0.05, padDistance: 6 })).toBe('arm');
    expect(feed(c, { ...home, onGround: false, agl: 2, padDistance: 6 })).toBe('home');
  });

  it('reports a change of step once', () => {
    const c = new TutorialCoach();
    expect(c.update(0.02, base)).toBe(false);
    expect(c.update(0.02, { ...base, armed: true })).toBe(true);
    expect(c.update(0.02, { ...base, armed: true })).toBe(false);
  });
});
