/**
 * Debrief coaching: pick the one or two things that would most improve the
 * next attempt and say what to do about them with the sticks.
 *
 * The debrief gives the result for every metric, but only the weakest one or
 * two get advice. A wall of corrections is not something a pilot can act on.
 */

import { medalRank } from './math';
import { METRIC_INFO, metricScore } from './metrics';
import type { CoachingTip, LessonDef, LessonResult, MetricId, MetricResult } from './types';

/** The parts of a result the coach looks at. A full `LessonResult` fits. */
export type CoachingInput = Pick<LessonResult, 'completed' | 'metrics'> & Partial<Pick<LessonResult, 'failReason' | 'failKind'>>;

type TipWriter = (m: MetricResult, lesson: LessonDef) => { title: string; body: string };

function hasObjective(lesson: LessonDef, type: LessonDef['objectives'][number]['type']): boolean {
  return lesson.objectives.some((o) => o.type === type);
}

function tiltLimit(lesson: LessonDef): number {
  return lesson.setup.acroTrainerLimit ?? 0;
}

const TIPS: Record<MetricId, TipWriter> = {
  time: (m, lesson) =>
    hasObjective(lesson, 'gates')
      ? {
          title: 'Find the time in the turns',
          body: `The run took ${m.display}. Most of that is lost in the turns, not on the straights. Start each turn earlier, look at the next gate before you reach the one in front, and hold a steady throttle through the turn instead of cutting it and punching back in.`,
        }
      : {
          title: 'Cut the waiting, not the care',
          body: `The run took ${m.display}. Set your height with the throttle first, then move. Fly straight to each task, stop once, and leave alone any error that is already inside the tolerance.`,
        },

  crashes: (m) => ({
    title: 'Fly it at a pace you can finish',
    body: `You crashed ${m.value === 1 ? 'once' : `${m.value.toFixed(0)} times`}. A real quad would be in pieces. Slow down until you can finish three runs without a crash, then add speed back a little at a time. Most crashes start with too much throttle going into a turn or a move.`,
  }),

  gatesMissed: (m) => ({
    title: 'Line up earlier',
    body: `You missed ${m.value === 1 ? 'a gate' : `${m.value.toFixed(0)} gates`}. A miss is decided two seconds before you get there. Turn the nose onto the gate early with yaw, level the roll, and fly the last few metres straight. If you are still turning as you arrive, you turned in too late.`,
  }),

  altitudeRms: (m) => ({
    title: 'Smaller throttle moves',
    body: `Your height wandered by ${m.display}. The throttle moves that hold a height are a few millimetres of stick. Find the hover point near 30 percent, make one small correction, and wait a beat to see what it did before adding another. Watch the horizon in the picture, not the ground under you.`,
  }),

  positionRms: (m, lesson) => ({
    title: 'Level the quad after every nudge',
    body: `You sat ${m.display} from the middle on average. Drift comes from a tilt you left in. In acro the quad keeps the angle you gave it, so after each nudge on the right stick give an equal nudge back.${
      (lesson.setup.wind?.speed ?? 0) > 0 ? ' In wind, hold a small steady lean into it and correct around that.' : ''
    } Pick a mark on the horizon and keep it still in the frame.`,
  }),

  zoneTimePct: (m) => ({
    title: 'Get in, stop, then hold',
    body: `You were inside the box ${m.value.toFixed(0)} percent of the time. Arrive slowly, stop completely, then hold. If you slide out, come back at walking pace. Arriving fast and overshooting costs more time than a slow approach.`,
  }),

  throttleSmoothness: (m) => ({
    title: 'Stop pumping the throttle',
    body: `Your throttle moved at ${m.value.toFixed(0)} percent of its travel per second on average. That is the cycle of adding too much, then cutting too much. Pinch the stick or rest a fingertip against it, make half the correction you think you need, and pause before the next one.`,
  }),

  stickSmoothness: (m) => ({
    title: 'Quieter right hand',
    body: `Your sticks moved at ${m.value.toFixed(0)} percent of full deflection per second on average, more than the quad needed. Use pressure rather than movement, ignore errors too small to see on screen, and plan each turn so that one smooth input does the work of three quick ones.`,
  }),

  lapConsistency: (m) => ({
    title: 'Fly the same lap every time',
    body: `Your lap times varied by ${m.display}. Choose a reference for each turn, such as a gate edge or a pole, and start the turn at the same place on every lap. Do not chase one fast lap. Bring the slow laps up to the others.`,
  }),

  bestLap: (m) => ({
    title: 'Straighter line, steadier throttle',
    body: `Your best lap was ${m.display}. A faster lap comes from a shorter line and a steadier throttle, not from more throttle. Finish each turn before the gate so you fly through it already pointing at the next one, and hold one height so no thrust is spent on climbing.`,
  }),

  landingOffset: (m) => ({
    title: 'Stop over the pad, then descend',
    body: `You came to rest ${m.display} from the centre. Stop over the pad about a metre up and hold it there for a second. Then lower the throttle a little and let the quad sink. Trying to fix the position in the last half metre only pushes the quad sideways.`,
  }),

  touchdownSpeed: (m) => ({
    title: 'Catch it before the ground',
    body: `You touched down sinking at ${m.display}. Come down slowly from a metre, add a touch of throttle just before the quad touches, and lower the throttle to zero once it is down. Do not chop the throttle in the air. Close to the ground the air cushion makes the quad float, so be patient.`,
  }),

  batteryReserve: (m) => ({
    title: 'Use less throttle and turn for home sooner',
    body: `You landed with ${m.value.toFixed(0)} percent of the pack left. On a real pack that is cell damage or a long walk. Watch the voltage, cruise instead of punching, and head for the pad while there is still enough for a go-around. Full throttle uses many times the current of a cruise.`,
  }),

  maxTilt: (m, lesson) => ({
    title: 'Less angle, more patience',
    body: `You leaned over as far as ${m.value.toFixed(0)} degrees.${
      tiltLimit(lesson) > 0
        ? ` The tilt limit is ${tiltLimit(lesson)} degrees. If you reach it, you are holding the stick over instead of tapping it.`
        : ''
    } For this drill use a small tilt and wait for the quad to move. Tilt, level, then let it coast.`,
  }),
};

const CRASH_TIP: CoachingTip = {
  title: 'The run ended in a crash',
  body: 'Think back to the two seconds before it. It is usually too much speed, a late turn, or throttle left in while the quad was pointing at the ground. Fly the next attempt slower than feels necessary and finish it. A finished slow run teaches more than half a fast one.',
};

const TIMEOUT_TIP: CoachingTip = {
  title: 'Out of time',
  body: 'You ran out of time. Do not rush the flying. Cut the waiting instead: take off promptly, fly straight to the task, and stop making corrections that are smaller than the tolerance.',
};

const ALL_GOLD_TIP: CoachingTip = {
  title: 'Gold on every measure',
  body: 'Nothing here needs fixing. Fly it twice more to the same standard before moving on. Being able to repeat it is what counts on a real quad.',
};

/** A tip for one metric (every MetricId has one). */
export function tipForMetric(metric: MetricResult, lesson: LessonDef): CoachingTip {
  const t = TIPS[metric.id](metric, lesson);
  return { metric: metric.id, title: t.title, body: t.body };
}

/** The tip shown when a run ends in a crash. */
export function crashTip(): CoachingTip {
  return { ...CRASH_TIP };
}

/** The tip shown when a run reaches its time limit. */
export function timeoutTip(): CoachingTip {
  return { ...TIMEOUT_TIP };
}

/**
 * Scored metrics from weakest to strongest: lowest medal first, and within a
 * medal the one furthest from the next threshold. Gold metrics and metrics
 * with no value are left out.
 */
export function weakestMetrics(metrics: MetricResult[]): MetricResult[] {
  return metrics
    .filter((r) => r.thresholds !== undefined && Number.isFinite(r.value) && r.medal !== 'gold')
    .map((r) => ({ r, rank: medalRank(r.medal), score: metricScore(r.id, r.value, r.thresholds!) }))
    .sort((a, b) => a.rank - b.rank || a.score - b.score)
    .map((x) => x.r);
}

/**
 * Coaching for a finished run: at most two tips.
 *
 * - A run that ended in a crash or ran out of time gets the tip for that
 *   first, then one for its weakest scored metric if there is one to give.
 * - A completed run gets a tip for each of its weakest one or two metrics.
 * - A completed run with gold everywhere is told to repeat it.
 * - A run the pilot quit gets no advice.
 */
export function tipsFor(result: CoachingInput, lesson: LessonDef): CoachingTip[] {
  const tips: CoachingTip[] = [];
  const kind = result.completed ? undefined : result.failKind;
  if (!result.completed && kind === 'abort') return tips;
  if (kind === 'crash') tips.push(crashTip());
  else if (kind === 'timeout') tips.push(timeoutTip());

  // Do not say the same thing twice: the crash tip covers crashes, the timeout tip covers time.
  const covered: MetricId | null = kind === 'crash' ? 'crashes' : kind === 'timeout' ? 'time' : null;
  const weak = weakestMetrics(result.metrics).filter((r) => r.id !== covered);
  const room = 2 - tips.length;
  for (let i = 0; i < weak.length && i < room; i++) tips.push(tipForMetric(weak[i], lesson));

  if (tips.length === 0 && result.completed) tips.push({ ...ALL_GOLD_TIP });
  return tips;
}

/** Label of a metric, for callers that only have the id. */
export function metricLabel(id: MetricId): string {
  return METRIC_INFO[id].label;
}
