/**
 * Menu screens. Each function builds a DOM tree and wires it to callbacks;
 * none of them touch the simulation.
 */

import type { Sticks } from '../sim/controller';
import { rankFor, type CampaignStore } from '../game/campaign';
import { ASSIST_INFO, ASSIST_ORDER, briefLine, missionLoad, type Assist, type CampaignProgress, type MapShow, type MissionDef, type MissionResult } from '../game/missionTypes';
import { CAST, type RadioLine, type Speaker } from '../game/radio';
import type { Settings } from '../game/settings';
import type { InputManager, InputSource } from '../input/manager';
import { MappingWizard, sticksFromProfile, WIZARD_PROMPTS, type InputProfile } from '../input/profile';
import { SKY_PRESETS } from '../render/environment';
import { QUAD_PRESETS } from '../sim/params';
import { AIRFRAMES } from '../sim/parts';
import type { Workshop } from '../game/workshop';
import { BEGINNER_RATES, DEFAULT_RATES, maxRate, type RatesProfile } from '../sim/rates';
import { importBetaflightRates } from '../sim/ratesImport';
import { LESSONS, lessonsInStage, METRIC_INFO, STAGES, type ProgressStore } from '../training';
import type { LessonDef, LessonProgress, LessonResult, Medal } from '../training/types';
import { clear, h, lapClock, svg, type Child } from './dom';

// ------------------------------------------------------------------ shared bits

export interface ControllerStatus {
  name: string | null;
  needsSetup: boolean;
  blocked: boolean;
  source: InputSource;
}

/** "OpenTX RM TX16S Joystick (Vendor: 1209 Product: 4f54)" -> "OpenTX RM TX16S Joystick" */
export function deviceLabel(id: string): string {
  const s = id.replace(/\s*\((?:STANDARD GAMEPAD\s*)?Vendor:.*?\)\s*$/i, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim();
  return s.length > 0 ? s : 'Controller';
}

function medalChip(m: Medal, big = false, none = 'No medal'): HTMLElement {
  return h('span', { class: `medal ${m === 'none' ? '' : m}${big ? ' big' : ''}` }, m === 'none' ? none : m);
}

interface BtnOpts {
  primary?: boolean;
  quiet?: boolean;
  /** Small print on the right: a key, a count. */
  small?: string;
  disabled?: boolean;
  /** Two-digit position in a numbered list of choices, shown before the label. */
  index?: string;
  /** Compact size, for utility rows. */
  compact?: boolean;
}

export function btn(label: Child, onClick: () => void, opts: BtnOpts = {}): HTMLButtonElement {
  return h(
    'button',
    { class: `btn${opts.primary ? ' primary' : ''}${opts.quiet ? ' quiet' : ''}${opts.compact ? ' sm' : ''}`, type: 'button', onclick: onClick, disabled: opts.disabled === true },
    opts.index ? h('i', { class: 'ix', 'aria-hidden': 'true' }, opts.index) : null,
    h('span', null, label),
    opts.small ? h('small', null, opts.small) : null,
  );
}

function controllerStatus(c: ControllerStatus): HTMLElement {
  if (c.blocked) {
    return h(
      'div',
      { class: 'status warn' },
      h('b', null, 'Controllers are blocked here. '),
      'This page is not allowed to read a radio or gamepad while it is embedded in another page. Open the game in its own browser tab. The keyboard works, but it is only good for a look around.',
    );
  }
  if (c.name === null) {
    return h(
      'div',
      { class: 'status warn' },
      h('b', null, 'No controller found. '),
      'Plug in your radio by USB (choose joystick mode on the radio) or a gamepad, then move a stick or press a button so the browser can see it. The keyboard works, but you cannot learn to fly on it.',
    );
  }
  if (c.needsSetup) {
    return h('div', { class: 'status warn' }, h('b', null, deviceLabel(c.name)), ' is connected but not set up yet. Run Controller setup first.');
  }
  return h(
    'div',
    { class: 'status ok' },
    h('b', null, deviceLabel(c.name)),
    c.source === 'radio' ? ' is ready. Full-travel throttle, no deadzone.' : ' is ready. Throttle is centre-up because the stick springs back.',
  );
}

/** One line on what the game is reading the sticks from. Pressing it opens Controller setup. */
function controllerChip(c: ControllerStatus, onClick: () => void): HTMLElement {
  let text = 'Keyboard';
  let kind = '';
  let detail = 'no controller';
  if (c.blocked) {
    text = 'Controllers blocked in this frame';
    kind = ' warn';
    detail = '';
  } else if (c.name !== null) {
    detail = deviceLabel(c.name);
    if (c.needsSetup) {
      text = 'Controller needs setup';
      kind = ' warn';
    } else {
      text = c.source === 'radio' ? 'Radio ready' : 'Gamepad ready';
      kind = ' ok';
    }
  }
  return h(
    'button',
    { class: `chip${kind}`, type: 'button', onclick: onClick, title: 'Controller setup', 'aria-label': `${text}${detail ? `, ${detail}` : ''}. Open controller setup` },
    h('i', { class: 'dot', 'aria-hidden': 'true' }),
    h('span', null, text),
    detail ? h('small', null, detail) : null,
  );
}

/** Who is flying, and so whether flights are being recorded. Opens the pilot screen. */
export function pilotChipDetail(pilot: string | null, waiting: number): string {
  return pilot === null ? 'set a pilot name' : waiting > 0 ? `${pilot} · ${waiting} to send` : pilot;
}

function pilotChip(pilot: string | null, waiting: number, onClick: () => void): HTMLElement {
  const detail = pilotChipDetail(pilot, waiting);
  return h(
    'button',
    {
      class: `chip pilot${pilot === null ? '' : ' ok'}`,
      type: 'button',
      onclick: onClick,
      title: 'Pilot name',
      'aria-label': pilot === null ? 'Not recording. Set a pilot name' : `Pilot ${pilot}. Flights are recorded. Change the pilot name`,
    },
    h('i', { class: 'dot', 'aria-hidden': 'true' }),
    h('span', null, pilot === null ? 'Not recording' : 'Pilot'),
    h('small', null, detail),
  );
}

function starRow(n: number, big = false): HTMLElement {
  return h('span', { class: `stars${big ? ' big' : ''}`, 'aria-label': `${n} of 3 stars` }, h('b', null, '★'.repeat(n)), '★'.repeat(3 - n));
}

function rankCard(score: number): HTMLElement {
  const rank = rankFor(score);
  const span = rank.next === null ? 1 : (score - rank.floor) / Math.max(1, rank.next - rank.floor);
  const bar = h('i');
  bar.style.width = `${Math.round(Math.max(0, Math.min(1, span)) * 100)}%`;
  return h(
    'div',
    { class: 'rank' },
    h('div', null, h('span', { class: 'label' }, 'Rank'), h('div', { class: 'rank-name' }, rank.name)),
    h(
      'div',
      { class: 'rank-bar' },
      h('div', { class: 'progress' }, bar),
      h('span', { class: 'label' }, rank.next === null ? `${score} points. Top rank.` : `${score} points. Next rank at ${rank.next}.`),
    ),
  );
}

/**
 * "Training" for the guided first flight, otherwise "Operation 3" (or
 * "Operation 3 of 10"). The tutorial is not numbered, so operations count from 1.
 */
export function missionLabel(missions: readonly MissionDef[], def: MissionDef, withTotal = false): string {
  if (def.tutorial) return 'Training';
  let n = 0;
  let total = 0;
  for (const m of missions) {
    if (m.tutorial) continue;
    total++;
    if (m === def) n = total;
  }
  return withTotal ? `Operation ${n} of ${total}` : `Operation ${n}`;
}

/** Header of a full-page list: Back on the left, what the page is, a count on the right. */
export function pageHead(eyebrow: string, title: string, count: string, back: () => void): HTMLElement {
  return h(
    'header',
    { class: 'page-head' },
    btn('Back', back, { compact: true, small: 'Esc' }),
    h('div', { class: 'page-title' }, h('span', { class: 'label' }, eyebrow), h('h2', null, title)),
    h('span', { class: 'count num' }, count),
  );
}

// ------------------------------------------------------------------ title screen

export interface TitleModel {
  progress: ProgressStore;
  campaign: CampaignStore;
  missions: MissionDef[];
  controller: ControllerStatus;
  /** The first entry of the campaign that is open and not yet completed, or null when all are done. */
  nextMission: MissionDef | null;
  /** The pilot name flights are recorded under, or null when nothing is recorded. */
  pilot: string | null;
  /** Recorded flights not yet sent. */
  waiting: number;
  workshop: Workshop;
  /** A study flight: the pilot is pinned to the stock aircraft, and the workshop is closed. */
  study?: boolean;
}

export interface TitleActions {
  pilot(): void;
  leaderboard(): void;
  /** Open the briefing of the next entry (or the operations list when there is none). */
  play(): void;
  operations(): void;
  school(): void;
  freeFlight(): void;
  workshop(): void;
  setup(): void;
  settings(): void;
  info(): void;
}

/** The line under the Workshop button: what is on the bench, and whether a level has opened anything since. */
function workshopLine(w: Workshop): string {
  const id = w.airframe;
  const fresh = w.freshCount(id);
  return fresh > 0 ? `${AIRFRAMES[id].name} · ${fresh} new` : `${AIRFRAMES[id].name} · level ${w.level(id)}`;
}

export function titleScreen(m: TitleModel, a: TitleActions): HTMLElement {
  const passed = LESSONS.filter((l) => m.progress.get(l.id).bestMedal !== 'none').length;
  const stars = m.campaign.totalStars();
  const score = m.campaign.totalScore();
  const rank = rankFor(score);
  const span = rank.next === null ? 1 : (score - rank.floor) / Math.max(1, rank.next - rank.floor);
  const bar = h('i');
  bar.style.width = `${Math.round(Math.max(0, Math.min(1, span)) * 100)}%`;
  const next = m.nextMission;
  const playLine = next ? (next.tutorial ? next.title : `${missionLabel(m.missions, next)}: ${next.title}`) : 'All operations complete';

  const play = h(
    'button',
    { class: 'btn primary play', type: 'button', onclick: a.play },
    h('span', { class: 'play-word' }, 'Play'),
    h('small', null, playLine),
    h('i', { class: 'play-mark', 'aria-hidden': 'true' }),
  );

  const dock = h(
    'div',
    { class: 'dock' },
    h('div', { class: 'brand' }, h('span', { class: 'label' }, 'FPV drone operations'), h('h1', null, 'Stick', h('span', null, 'time'))),
    h(
      'div',
      { class: 'rank-mini', title: rank.next === null ? 'Top rank' : `Next rank at ${rank.next} points` },
      h('span', { class: 'label' }, 'Rank'),
      h('b', null, rank.name),
      h('div', { class: 'progress' }, bar),
      h('span', { class: 'num' }, rank.next === null ? String(score) : `${score} / ${rank.next}`),
    ),
    h(
      'nav',
      { class: 'nav', 'aria-label': 'Main' },
      play,
      btn('Operations', a.operations, { index: '01', small: `${stars.earned} / ${stars.possible} stars` }),
      btn('Flight school', a.school, { index: '02', small: `${passed} / ${LESSONS.length} passed` }),
      btn('Free flight', a.freeFlight, { index: '03', small: 'no task' }),
      m.study ? null : btn('Workshop', a.workshop, { index: '04', small: workshopLine(m.workshop) }),
    ),
    h(
      'nav',
      { class: 'util', 'aria-label': 'More' },
      btn('Controller', a.setup, { compact: true }),
      btn('Settings', a.settings, { compact: true }),
      btn('Leaderboard', a.leaderboard, { compact: true }),
      btn('How it works', a.info, { compact: true }),
    ),
    h(
      'div',
      { class: 'chips' },
      pilotChip(m.pilot, m.waiting, a.pilot),
      controllerChip(m.controller, a.setup),
      m.study ? h('span', { class: 'chip', title: 'You were given a study link: operations and free flight are flown on the stock five-inch, so every pilot in the study has the same aircraft.' }, 'Study flights: stock aircraft') : null,
    ),
  );

  return h('div', { class: 'screen title' }, dock);
}

// ------------------------------------------------------------------ operations list

export interface OperationsModel {
  campaign: CampaignStore;
  missions: MissionDef[];
  nextMission: MissionDef | null;
}

export function operationsScreen(m: OperationsModel, a: { mission(m: MissionDef): void; back(): void }): HTMLElement {
  const stars = m.campaign.totalStars();
  const ops = m.missions.filter((q) => !q.tutorial).length;
  const box = h('section', { class: 'stage' });
  let n = 0;
  for (const mission of m.missions) {
    const p = m.campaign.get(mission.id);
    const open = m.campaign.isUnlocked(mission);
    if (!mission.tutorial) n++;
    const isNext = mission === m.nextMission;
    box.append(
      h(
        'button',
        {
          class: `lesson op${isNext ? ' next' : ''}`,
          type: 'button',
          disabled: !open,
          'data-autofocus': isNext,
          onclick: () => a.mission(mission),
          title: open ? '' : 'Complete the one before this to open it',
        },
        h('span', { class: 'ix' }, mission.tutorial ? 'Training' : `Op ${String(n).padStart(2, '0')}`),
        h('span', null, h('span', { class: 't' }, mission.title), h('br'), h('span', { class: 's' }, mission.summary)),
        open ? starRow(p.bestStars) : h('span', { class: 'medal' }, 'Locked'),
        h('span', { class: 'go' }, !open ? '' : p.bestScore > 0 ? `Best ${p.bestScore}` : 'Briefing'),
      ),
    );
  }
  return h(
    'div',
    { class: 'screen page' },
    h(
      'div',
      { class: 'page-col' },
      pageHead('Brackenfield valley', 'Operations', `${stars.earned} / ${stars.possible} stars`, a.back),
      rankCard(m.campaign.totalScore()),
      box,
      h('p', { class: 'note plain' }, `${ops} operations. Finish one to open the next. Score earns up to three stars each, and your total raises your rank.`),
    ),
  );
}

// ------------------------------------------------------------------ flight school list

export interface SchoolModel {
  progress: ProgressStore;
  /** The lesson to offer first, or null when the school is finished. */
  nextLesson: LessonDef | null;
}

export function schoolScreen(m: SchoolModel, a: { lesson(l: LessonDef): void; checklist(): void; back(): void }): HTMLElement {
  const passed = LESSONS.filter((l) => m.progress.get(l.id).bestMedal !== 'none').length;
  const col = h(
    'div',
    { class: 'page-col' },
    pageHead('Learn to fly acro', 'Flight school', `${passed} / ${LESSONS.length} passed`, a.back),
    h(
      'div',
      { class: 'actions' },
      m.nextLesson ? btn(`Continue: ${m.nextLesson.title}`, () => a.lesson(m.nextLesson!), { primary: true, small: 'Enter' }) : null,
      btn('Before your first real pack', a.checklist, { small: 'checklist' }),
    ),
  );
  STAGES.forEach((stage, i) => {
    const sp = m.progress.stageProgress(i);
    const box = h(
      'section',
      { class: 'stage' },
      h(
        'header',
        null,
        h('span', { class: 'idx' }, String(i + 1).padStart(2, '0')),
        h('h3', null, stage.title),
        h('span', { class: 'outcome' }, stage.outcome),
        h('span', { class: 'count' }, `${sp.done} / ${sp.total}`),
      ),
    );
    for (const l of lessonsInStage(i)) {
      const p = m.progress.get(l.id);
      const open = m.progress.isUnlocked(l);
      box.append(
        h(
          'button',
          { class: 'lesson', type: 'button', disabled: !open, onclick: () => a.lesson(l), title: open ? '' : `Earn ${l.unlock} on the lesson before this one to open it` },
          medalChip(p.bestMedal, false, p.attempts > 0 ? 'Tried' : open ? 'New' : 'Locked'),
          h('span', null, h('span', { class: 't' }, l.title), h('br'), h('span', { class: 's' }, l.summary)),
          h('span', { class: 'go' }, open ? 'Briefing' : `Needs ${l.unlock}`),
        ),
      );
    }
    col.append(box);
  });
  return h('div', { class: 'screen page' }, col);
}

// ------------------------------------------------------------------ how it works

/** One stick of a radio, drawn with what each direction does and the key that does it. */
function stickDiagram(title: string, up: [string, string], down: [string, string], left: [string, string], right: [string, string]): HTMLElement {
  const key = (x: number, y: number, text: string): SVGElement =>
    svg('g', null, svg('rect', { x: x - 15, y: y - 13, width: 30, height: 26, rx: 3, class: 'sd-key' }), svg('text', { x, y: y + 5, class: 'sd-keytext', 'text-anchor': 'middle' }, text));
  const word = (x: number, y: number, text: string): SVGElement => svg('text', { x, y, class: 'sd-word', 'text-anchor': 'middle' }, text);
  const drawing = svg(
    'svg',
    { viewBox: '0 0 300 252', role: 'img', 'aria-label': `${title}. Up: ${up[0]}, key ${up[1]}. Down: ${down[0]}, key ${down[1]}. Left: ${left[0]}, key ${left[1]}. Right: ${right[0]}, key ${right[1]}.` },
    // the gate the stick moves in
    svg('rect', { x: 98, y: 74, width: 104, height: 104, rx: 6, class: 'sd-gate' }),
    svg('line', { x1: 150, y1: 82, x2: 150, y2: 170, class: 'sd-axis' }),
    svg('line', { x1: 106, y1: 126, x2: 194, y2: 126, class: 'sd-axis' }),
    svg('path', { d: 'M150 86 l-6 9 h12 z', class: 'sd-arrow' }),
    svg('path', { d: 'M150 166 l-6 -9 h12 z', class: 'sd-arrow' }),
    svg('path', { d: 'M110 126 l9 -6 v12 z', class: 'sd-arrow' }),
    svg('path', { d: 'M190 126 l-9 -6 v12 z', class: 'sd-arrow' }),
    svg('circle', { cx: 150, cy: 126, r: 9, class: 'sd-stick' }),
    // what each direction does, and its key
    word(150, 18, up[0]),
    key(150, 46, up[1]),
    key(150, 206, down[1]),
    word(150, 244, down[0]),
    word(50, 100, left[0]),
    key(50, 126, left[1]),
    word(250, 100, right[0]),
    key(250, 126, right[1]),
  );
  return h('figure', { class: 'stickfig' }, drawing as unknown as HTMLElement, h('figcaption', null, title));
}

/** Key, what it does in Easy, what it does in the other assists. */
const INFO_KEYS: [string, string, string][] = [
  ['W / S', 'Climb and descend. Let go to hover.', 'Throttle up and down. It stays where you leave it.'],
  ['A / D', 'Turn left and right.', 'Yaw left and right.'],
  ['Arrow keys', 'Fly forward, back and sideways.', 'Pitch and roll.'],
  ['X', 'Not needed.', 'Cut the throttle to zero.'],
];

const INFO_KEYS_COMMON: [string, string][] = [
  ['Shift', 'Full stick instead of part, while held.'],
  ['Enter', 'Start or stop the motors.'],
  ['R', 'Reset to the pad.'],
  ['C', 'Change the view: first person, third person, from the ground.'],
  ['Esc or P', 'Pause.'],
  ['F', 'Full screen.'],
];

export function infoScreen(a: { back(): void; setup(): void }): HTMLElement {
  const sec = (title: string, ...children: Child[]): HTMLElement => h('section', { class: 'info-sec' }, h('h3', null, title), ...children);
  const kbd = (text: string): HTMLElement => h('kbd', null, text);
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card wide info' },
      h(
        'header',
        null,
        h('span', { class: 'label' }, 'How it works'),
        h('h2', null, 'An FPV drone game with a flight school inside'),
        h('p', null, 'You fly a small quadcopter through its own camera. The valley and everything in it are invented: no real places, no people.'),
      ),
      h(
        'section',
        { class: 'info-sec info-fly' },
        h('h3', null, 'Flying a quad'),
        h(
          'div',
          { class: 'stickrow' },
          stickDiagram('Left stick: throttle and yaw', ['Up', 'W'], ['Down', 'S'], ['Turn left', 'A'], ['Turn right', 'D']),
          stickDiagram('Right stick: pitch and roll', ['Forward', '↑'], ['Back', '↓'], ['Left', '←'], ['Right', '→']),
        ),
        h(
          'ul',
          null,
          h('li', null, h('b', null, 'Throttle'), ' is power. More and the quad climbs, less and it sinks.'),
          h('li', null, h('b', null, 'Yaw'), ' turns it on the spot.'),
          h('li', null, h('b', null, 'Pitch'), ' tips the nose down to fly forward, up to slow or back away.'),
          h('li', null, h('b', null, 'Roll'), ' tips it left or right to slide sideways.'),
        ),
      ),
      h(
        'div',
        { class: 'info-grid' },
        h(
          'div',
          { class: 'info-col' },
          sec(
            'Flight assists',
            h(
              'div',
              { class: 'assists' },
              ...ASSIST_ORDER.map((k) => {
                const info = ASSIST_INFO[k];
                return h('div', { class: 'assist' }, h('b', null, info.label), h('span', { class: 'num' }, `score x${info.multiplier}`), h('p', null, info.blurb));
              }),
            ),
            h('p', { class: 'help' }, 'Choose one on a mission briefing or in Free flight. Start in Easy and take less help as it gets comfortable.'),
          ),
          sec(
            'Keyboard',
            h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                { class: 'metrics keys' },
                h('thead', null, h('tr', null, h('th', null, 'Key'), h('th', null, 'In Easy'), h('th', null, 'In the other assists'))),
                h(
                  'tbody',
                  null,
                  ...INFO_KEYS.map(([k, easy, manual]) => h('tr', null, h('td', null, kbd(k)), h('td', null, easy), h('td', null, manual))),
                  ...INFO_KEYS_COMMON.map(([k, what]) => h('tr', null, h('td', null, kbd(k)), h('td', { colspan: 2 }, what))),
                ),
              ),
            ),
          ),
        ),
        h(
          'div',
          { class: 'info-col' },
          sec(
            'Radio or gamepad',
            h(
              'ul',
              null,
              h('li', null, 'A radio plugged in by USB is the best way to fly. Choose joystick mode on the radio when it asks. A gamepad works too.'),
              h('li', null, 'Move a stick or press a button so the browser can see the controller, then run Controller setup.'),
              h('li', null, 'A gamepad stick springs back to the middle, so the middle is zero throttle and fully up is full.'),
              h('li', null, 'If controllers are blocked, the game is embedded in another page. Open it in its own browser tab.'),
              h('li', null, 'The keyboard is fine in Easy. In the other assists it is only good for a look around.'),
            ),
          ),
          sec(
            'Operations',
            h(
              'ul',
              null,
              h('li', null, h('b', null, 'Route: '), 'fly through the orange markers in order.'),
              h('li', null, h('b', null, 'Mark: '), 'hold the centre of the picture on the target until its ring fills. In third person, use the aim ring. You need a clear view from within 70 metres.'),
              h('li', null, h('b', null, 'Destroy: '), 'fly into the target. That drone is used up and the next one lifts from the launch point.'),
              h('li', null, h('b', null, 'Deliver: '), 'land inside the circle and come to a stop.'),
              h('li', null, h('b', null, 'Sentry posts '), 'shoot down a drone they can see for long enough. Buildings, trees and hills hide you.'),
              h('li', null, h('b', null, 'Jammers '), 'break up the picture. Stay close to one for long and the link is lost.'),
              h('li', null, 'Drones are limited. Score earns up to three stars per operation, and your total raises your rank.'),
            ),
          ),
          sec(
            'Flight school',
            h('p', null, `${LESSONS.length} lessons in ${STAGES.length} stages, from a first hover to rolls, flips and race laps, flown in acro: the mode real FPV quads are flown in. Each lesson is scored on things that are measured and awards bronze, silver or gold.`),
          ),
          sec(
            'Good to know',
            h(
              'ul',
              null,
              h('li', null, 'Progress and settings are kept in this browser only. There is no account.'),
              h('li', null, 'Nobody has measured whether skills learned here carry over to a real quad.'),
            ),
          ),
        ),
      ),
      h('div', { class: 'actions' }, btn('Back', a.back, { primary: true, small: 'Esc' }), btn('Controller setup', a.setup)),
    ),
  );
}

// ------------------------------------------------------------------ operations

/** Who is speaking: a small name plate in that person's colour. */
export function voiceBadge(who: Speaker): HTMLElement {
  return h('span', { class: 'voice', style: `--hue:${CAST[who].hue}`, title: CAST[who].role }, CAST[who].name);
}

export function missionBriefingScreen(
  def: MissionDef,
  /** What to call it above the title: "Training", or "Operation 3 of 10" (see `missionLabel`). */
  label: string,
  p: CampaignProgress,
  assist: Assist,
  controller: ControllerStatus,
  /** Draw the map, ringing what `show` names (null for nothing). */
  drawMap: (canvas: HTMLCanvasElement, show: MapShow | null) => void,
  view: 'fpv' | 'chase',
  a: { fly(): void; back(): void; setup(): void; assist(v: Assist): void; view(v: 'fpv' | 'chase'): void; workshop: (() => void) | null; plan?: (() => void) | null },
  /** The build from the workshop that will be flown; null when the operation sets its own aircraft. */
  aircraft: { name: string; detail: string; caution?: string } | null = null,
): HTMLElement {
  const canvas = h('canvas', { class: 'opmap', 'aria-label': 'Map of the operation' });
  // Draw once it has a size.
  requestAnimationFrame(() => drawMap(canvas, null));
  // The orders, as the people who give them: pointing at a line rings what it is about on the map.
  let shown: MapShow | null = null;
  const point = (show: MapShow | null): void => {
    if (show === shown) return;
    shown = show;
    if (canvas.isConnected) drawMap(canvas, show);
  };
  const orders = h(
    'ol',
    { class: 'orders' },
    ...def.briefing.map((raw) => {
      const l = briefLine(raw);
      return h(
        'li',
        { class: `order${l.show ? ' points' : ''}`, tabindex: l.show ? 0 : undefined, onmouseenter: () => point(l.show), onmouseleave: () => point(null), onfocus: () => point(l.show), onblur: () => point(null) },
        voiceBadge(l.who),
        h('span', { class: 'said' }, l.text),
      );
    }),
  );
  const strikes = def.stages.reduce((n, s) => n + (s.type === 'strike' ? s.targets.length : 0), 0);
  const facts = [
    `${def.drones} drones`,
    strikes > 0 ? `${strikes} to destroy` : null,
    missionLoad(def) > 0 ? `${Math.round(missionLoad(def) * 1000)} g of supplies to carry` : null,
    `Time limit ${Math.floor(def.timeLimit / 60)}:${String(def.timeLimit % 60).padStart(2, '0')}`,
    `A good time is ${def.parTime} s`,
    def.lookouts.length > 0 ? `${def.lookouts.length} sentry ${def.lookouts.length === 1 ? 'post' : 'posts'}` : 'No sentry posts',
    def.jammers.length > 0 ? `${def.jammers.length} jammer${def.jammers.length === 1 ? '' : 's'}` : null,
    def.wind && def.wind.speed > 0 ? `Wind ${Math.round(def.wind.speed * 3.6)} km/h` : null,
  ].filter((x): x is string => x !== null);
  const blocked = controller.name !== null && controller.needsSetup;
  const assistRow = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Flight assist' });
  const assistNote = h('p', { class: 'help' });
  const drawAssist = (current: Assist): void => {
    clear(assistRow);
    for (const key of ASSIST_ORDER) {
      const info = ASSIST_INFO[key];
      assistRow.append(
        h(
          'button',
          {
            class: `tab${key === current ? ' on' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': key === current,
            onclick: () => {
              a.assist(key);
              drawAssist(key);
            },
          },
          info.label,
          h('small', null, ` x${info.multiplier}`),
        ),
      );
    }
    assistNote.textContent = `${ASSIST_INFO[current].blurb} Score multiplier x${ASSIST_INFO[current].multiplier}.`;
  };
  drawAssist(assist);
  const viewRow = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'View' });
  const drawView = (current: 'fpv' | 'chase'): void => {
    clear(viewRow);
    for (const [key, label] of [
      ['fpv', 'First person (FPV)'],
      ['chase', 'Third person'],
    ] as const) {
      viewRow.append(
        h(
          'button',
          {
            class: `tab${key === current ? ' on' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': key === current,
            onclick: () => {
              a.view(key);
              drawView(key);
            },
          },
          label,
        ),
      );
    }
  };
  drawView(view);
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card wide' },
      h('header', null, h('span', { class: 'label' }, label), h('h2', null, def.title), h('p', null, def.summary)),
      h(
        'div',
        { class: 'grid2' },
        h(
          'div',
          { style: 'display:flex;flex-direction:column;gap:12px' },
          h('h3', null, 'Orders'),
          orders,
          h('p', { class: 'note plain' }, facts.join('. '), '.'),
          h('h3', { style: 'margin-top:6px' }, 'View'),
          viewRow,
        ),
        h(
          'div',
          { style: 'display:flex;flex-direction:column;gap:8px' },
          canvas,
          h(
            'div',
            { class: 'legend' },
            h('span', { class: 'lg launch' }, 'Launch'),
            h('span', { class: 'lg route' }, 'Route / mark'),
            h('span', { class: 'lg strike' }, 'Destroy'),
            h('span', { class: 'lg drop' }, 'Land'),
            h('span', { class: 'lg sentry' }, 'Sentry range'),
            h('span', { class: 'lg jammer' }, 'Jammer'),
          ),
          h('h3', { style: 'margin-top:6px' }, 'Flight assist'),
          // The guided first flight is always flown with the most help.
          def.tutorial ? h('p', { class: 'help' }, `Flown in ${ASSIST_INFO.easy.label}: the drone holds its height and levels itself.`) : assistRow,
          def.tutorial ? null : assistNote,
        ),
      ),
      p.attempts > 0 ? h('p', { class: 'label' }, `Best so far: ${p.bestScore} points, ${p.bestStars} of 3 stars, ${p.attempts} ${p.attempts === 1 ? 'attempt' : 'attempts'}`) : null,
      blocked ? controllerStatus(controller) : null,
      // What will be launched sits beside the button that launches it, where it cannot scroll out of sight.
      h('div', { class: 'actions' }, btn('Launch', a.fly, { primary: true, small: 'Enter' }), a.plan ? btn('Plan the flight', a.plan, { small: 'P' }) : null, blocked ? btn('Controller setup', a.setup) : null, btn('Back', a.back, { quiet: true, small: 'Esc' }), aircraft ? aircraftBlock(aircraft, a.workshop, true) : null),
    ),
  );
}

export function missionDebriefScreen(
  r: MissionResult,
  def: MissionDef,
  rankBefore: string,
  totalScore: number,
  next: MissionDef | null,
  nextOpen: boolean,
  a: { again(): void; next(): void; menu(): void; replay?(): void; leaderboard?(): void },
  /** One line on whether this flight was recorded, and under which name. */
  recorded = '',
  /** What the flight earned the airframe (the workshop's panel), if anything. */
  earned: HTMLElement | null = null,
  /** The last word on the radio, if anybody had one. */
  said: RadioLine | null = null,
  /** The route that was planned against the one that was flown: a map to draw, and the two sets of figures. */
  planned: { draw(canvas: HTMLCanvasElement): void; rows: [string, string, string][] } | null = null,
): HTMLElement {
  const planMap = planned ? h('canvas', { class: 'opmap planned', 'aria-label': 'The route planned and the route flown' }) : null;
  if (planned && planMap) requestAnimationFrame(() => planMap.isConnected && planned.draw(planMap));
  const rank = rankFor(totalScore);
  const promoted = rank.name !== rankBefore;
  const rows = r.breakdown.map((line) => h('tr', null, h('td', null, line.label), h('td', { class: 'num' }, line.points > 0 ? `+${line.points}` : String(line.points))));
  const canAdvance = r.completed && next !== null && nextOpen;
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card' },
      h(
        'header',
        null,
        h('span', { class: 'label' }, `After action  ${def.title}`),
        h('h2', null, r.completed ? (def.tutorial ? 'Training complete' : 'Operation complete') : (r.failReason ?? (def.tutorial ? 'Training not finished' : 'Operation failed'))),
      ),
      said ? h('p', { class: 'quote' }, voiceBadge(said.who), h('span', null, `“${said.text}”`)) : null,
      h(
        'div',
        { class: 'result-head' },
        starRow(r.stars, true),
        h('div', { class: 'score' }, String(r.score), h('small', null, ' points')),
        h(
          'div',
          null,
          h('div', { class: 'num' }, `Time ${lapClock(r.time)}   Drones lost ${r.dronesLost}`),
          h('div', { class: 'label' }, `${ASSIST_INFO[r.assist].label}${def.lookouts.length > 0 ? (r.spotted ? '. Spotted by a sentry.' : '. Never spotted.') : ''}`),
          r.isBest ? h('div', { class: 'label', style: 'color:var(--ok)' }, 'New best score') : null,
        ),
      ),
      rows.length > 0
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'metrics' }, h('tbody', null, ...rows, h('tr', null, h('th', null, 'Total'), h('th', { class: 'num' }, String(r.score))))))
        : null,
      r.completed && r.stars < 3
        ? h('p', { class: 'note plain' }, `Two stars at ${def.stars[0]} points, three at ${def.stars[1]}. Lose fewer drones, beat ${def.parTime} seconds, stay unseen, or fly with less assist.`)
        : null,
      promoted ? h('div', { class: 'note' }, h('b', null, 'Promoted. '), `You are now ${rank.name}.`) : rankCard(totalScore),
      planned && planMap
        ? h(
            'details',
            { class: 'planned-box', open: true },
            h('summary', null, 'The plan, and the flight'),
            h(
              'div',
              { class: 'planned-grid' },
              planMap,
              h(
                'table',
                { class: 'breakdown' },
                h('thead', null, h('tr', null, h('th', null, ''), h('th', { class: 'num' }, 'Planned'), h('th', { class: 'num' }, 'Flown'))),
                h('tbody', null, ...planned.rows.map(([k, a, b]) => h('tr', null, h('td', null, k), h('td', { class: 'num' }, a), h('td', { class: 'num' }, b)))),
              ),
            ),
            h('div', { class: 'legend' }, h('span', { class: 'lg clear dashed' }, 'Planned'), h('span', { class: 'lg route' }, 'Flown')),
          )
        : null,
      earned,
      recorded ? h('p', { class: 'label' }, recorded) : null,
      h(
        'div',
        { class: 'actions' },
        canAdvance ? btn(`Next: ${next.title}`, a.next, { primary: true }) : null,
        btn(r.completed ? 'Fly it again' : 'Try again', a.again, { primary: !canAdvance, small: 'Enter' }),
        a.replay ? btn('Watch replay', a.replay) : null,
        a.leaderboard ? btn('Leaderboard', a.leaderboard) : null,
        btn('Operations', a.menu, { quiet: true, small: 'Esc' }),
      ),
    ),
  );
}

// ------------------------------------------------------------------ briefing

function setupFacts(l: LessonDef): string[] {
  const s = l.setup;
  const out: string[] = [];
  const quad = QUAD_PRESETS[s.quad ?? 'freestyle5'];
  if (quad) out.push(quad.name);
  out.push(s.mode && s.mode !== 'acro' ? `${s.mode} mode` : 'Acro mode');
  out.push((s.acroTrainerLimit ?? 0) > 0 ? `Tilt limit ${s.acroTrainerLimit} degrees` : 'No tilt limit');
  out.push(s.rates ? 'Gentle rates' : 'Your own rates');
  out.push(s.batteryDrain === false ? 'Battery does not run down' : (s.batteryUsed ?? 0) > 0 ? `Pack starts ${Math.round((s.batteryUsed ?? 0) * 100)}% used` : 'Full pack that runs down');
  if (s.wind && s.wind.speed > 0) out.push(`Wind ${Math.round(s.wind.speed * 3.6)} km/h${s.wind.gust > 0 ? ', gusty' : ''}`);
  if ((s.linkNoise ?? 0) > 0) out.push('Poor video link');
  out.push(l.crashPolicy === 'respawn' ? 'A crash is counted and you are put back' : 'A crash ends the run');
  out.push(`Time limit ${Math.round(l.timeLimit)} s`);
  return out;
}

export function briefingScreen(l: LessonDef, p: LessonProgress, controller: ControllerStatus, a: { fly(): void; back(): void; setup(): void }): HTMLElement {
  const stage = STAGES[l.stage];
  const rows = l.metrics.map((m) => {
    const info = METRIC_INFO[m.id];
    return h(
      'tr',
      null,
      h('td', null, info.label, h('span', { class: 'label' }, info.better === 'lower' ? '  lower is better' : '  higher is better')),
      h('td', { class: 'num' }, info.format(m.thresholds.bronze)),
      h('td', { class: 'num' }, info.format(m.thresholds.silver)),
      h('td', { class: 'num' }, info.format(m.thresholds.gold)),
    );
  });
  const blocked = controller.name !== null && controller.needsSetup;
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card' },
      h('header', null, h('span', { class: 'label' }, `Stage ${l.stage + 1}  ${stage ? stage.title : ''}`), h('h2', null, l.title), h('p', null, l.summary)),
      h('h3', null, 'What to do'),
      h('ol', null, ...l.briefing.map((b) => h('li', null, b))),
      h('div', { class: 'note' }, h('b', null, 'On a real quad: '), l.realWorld),
      h('h3', null, 'How it is scored'),
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'metrics' },
          h('thead', null, h('tr', null, h('th', null, 'Measured'), h('th', { class: 'num' }, 'Bronze'), h('th', { class: 'num' }, 'Silver'), h('th', { class: 'num' }, 'Gold'))),
          h('tbody', null, ...rows),
        ),
      ),
      h('p', { class: 'note plain' }, 'Your medal is the lowest one across these measures. ', setupFacts(l).join('. '), '.'),
      p.attempts > 0
        ? h('p', { class: 'label' }, `Best so far: ${p.bestMedal === 'none' ? 'no medal' : p.bestMedal}, score ${Math.round(p.bestScore)}, ${p.attempts} ${p.attempts === 1 ? 'attempt' : 'attempts'}`)
        : null,
      blocked ? controllerStatus(controller) : null,
      h(
        'div',
        { class: 'actions' },
        btn('Fly', a.fly, { primary: true, small: 'Enter' }),
        blocked ? btn('Controller setup', a.setup) : null,
        btn('Back', a.back, { quiet: true, small: 'Esc' }),
      ),
    ),
  );
}

// ------------------------------------------------------------------ pause

export function pauseScreen(
  title: string,
  kind: 'lesson' | 'mission' | 'training' | 'free',
  a: { resume(): void; restart(): void; settings(): void; setup(): void; info(): void; quit(): void; replay?(): void },
): HTMLElement {
  const restart = kind === 'lesson' ? 'Restart lesson' : kind === 'mission' ? 'Restart operation' : kind === 'training' ? 'Restart training' : 'Back to the pad';
  const quit = kind === 'lesson' ? 'Leave lesson' : kind === 'mission' ? 'Call off the operation' : kind === 'training' ? 'Leave training' : 'Back to the menu';
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card', style: 'width:min(420px,100%)' },
      h('header', null, h('span', { class: 'label' }, 'Paused'), h('h2', null, title)),
      h(
        'nav',
        { class: 'nav' },
        btn('Resume', a.resume, { primary: true, small: 'Esc' }),
        btn(restart, a.restart, { small: 'R' }),
        a.replay ? btn('Watch replay', a.replay, { small: 'so far' }) : null,
        btn('Settings', a.settings),
        btn('Controller setup', a.setup),
        btn('How it works', a.info),
        btn(quit, a.quit, { quiet: true }),
      ),
      h('p', { class: 'note plain' }, 'The quad carries on exactly where it was when you resume.'),
    ),
  );
}

// ------------------------------------------------------------------ debrief

export function debriefScreen(
  r: LessonResult,
  l: LessonDef,
  next: LessonDef | null,
  nextOpen: boolean,
  a: { again(): void; next(): void; menu(): void; replay?(): void },
  /** What the flight earned the airframe (the workshop's panel), if anything. */
  earned: HTMLElement | null = null,
): HTMLElement {
  const rows = r.metrics.map((m) =>
    h(
      'tr',
      null,
      h('td', null, m.label),
      h('td', { class: 'num' }, m.display),
      h('td', null, m.thresholds ? medalChip(m.medal, false, 'Below bronze') : h('span', { class: 'label' }, 'not scored')),
      h(
        'td',
        { class: 'num' },
        m.thresholds
          ? `${METRIC_INFO[m.id].format(m.thresholds.bronze)} / ${METRIC_INFO[m.id].format(m.thresholds.silver)} / ${METRIC_INFO[m.id].format(m.thresholds.gold)}`
          : '',
      ),
    ),
  );
  const headline = r.completed ? (r.medal === 'none' ? 'Finished, but below the standard' : 'Lesson passed') : (r.failReason ?? 'Run ended');
  const canAdvance = next !== null && nextOpen;
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card wide' },
      h('header', null, h('span', { class: 'label' }, `Debrief  ${l.title}`), h('h2', null, headline)),
      h(
        'div',
        { class: 'result-head' },
        medalChip(r.completed ? r.medal : 'none', true, r.completed ? 'No medal' : 'Not finished'),
        h('div', { class: 'score' }, String(Math.round(r.score)), h('small', null, ' / 100')),
        h(
          'div',
          null,
          h('div', { class: 'num' }, `Time ${lapClock(r.duration)}   Crashes ${r.crashes}`),
          r.isPersonalBest ? h('div', { class: 'label', style: 'color:var(--ok)' }, 'New personal best. Your ghost is saved.') : null,
          r.lapTimes.length > 0 ? h('div', { class: 'num' }, `Laps ${r.lapTimes.map(lapClock).join('  ')}`) : null,
        ),
      ),
      rows.length > 0
        ? h(
            'div',
            { class: 'table-wrap' },
            h(
              'table',
              { class: 'metrics' },
              h('thead', null, h('tr', null, h('th', null, 'Measured'), h('th', { class: 'num' }, 'You'), h('th', null, 'Medal'), h('th', { class: 'num' }, 'Bronze / silver / gold'))),
              h('tbody', null, ...rows),
            ),
          )
        : null,
      r.tips.length > 0 ? h('h3', null, 'What to work on') : null,
      r.tips.length > 0 ? h('div', { class: 'tips' }, ...r.tips.map((t) => h('div', { class: 'tip' }, h('b', null, t.title), h('span', null, t.body)))) : null,
      earned,
      h(
        'div',
        { class: 'actions' },
        canAdvance ? btn(`Next: ${next.title}`, a.next, { primary: true }) : null,
        btn('Fly it again', a.again, { primary: !canAdvance, small: 'Enter' }),
        a.replay ? btn('Watch replay', a.replay) : null,
        btn('Flight school', a.menu, { quiet: true, small: 'Esc' }),
      ),
      next !== null && !nextOpen ? h('p', { class: 'label' }, `Earn ${next.unlock} here to open "${next.title}".`) : null,
    ),
  );
}

// ------------------------------------------------------------------ form helpers

function rangeField(label: string, hint: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string, on: (v: number) => void): HTMLElement {
  const out = h('output', null, fmt(value));
  const id = `f-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const input = h('input', {
    type: 'range',
    id,
    min,
    max,
    step,
    value,
    oninput: () => {
      const v = Number(input.value);
      out.textContent = fmt(v);
      on(v);
    },
  });
  return h('div', { class: 'field' }, h('label', { for: id }, label), out, input, hint ? h('span', { class: 'help' }, hint) : null);
}

function selectField(label: string, hint: string, options: [string, string][], value: string, on: (v: string) => void): HTMLElement {
  const id = `f-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const sel = h('select', { id, onchange: () => on(sel.value) }, ...options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
  sel.value = value;
  return h('div', { class: 'field' }, h('label', { for: id }, label), sel, hint ? h('span', { class: 'help' }, hint) : null);
}

function checkField(label: string, hint: string, checked: boolean, on: (v: boolean) => void): HTMLElement {
  const id = `f-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const box = h('input', { type: 'checkbox', id, checked, onchange: () => on(box.checked) });
  box.checked = checked;
  return h('div', { class: 'field' }, h('label', { for: id }, label), box, hint ? h('span', { class: 'help' }, hint) : null);
}

function cloneRates(r: RatesProfile): RatesProfile {
  return { type: r.type, roll: { ...r.roll }, pitch: { ...r.pitch }, yaw: { ...r.yaw } };
}

const BETAFLIGHT_TYPE_DEFAULT: RatesProfile = {
  type: 'betaflight',
  roll: { a: 1, b: 0.7, expo: 0 },
  pitch: { a: 1, b: 0.7, expo: 0 },
  yaw: { a: 1, b: 0.7, expo: 0 },
};

/** Rates table that edits `settings.rates` in place. */
function ratesEditor(settings: Settings, changed: () => void): HTMLElement {
  const wrap = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  const render = (): void => {
    clear(wrap);
    const r = settings.rates;
    const actual = r.type === 'actual';
    const grid = h(
      'div',
      { class: 'rates' },
      h('span'),
      h('span', { class: 'hd' }, actual ? 'Centre deg/s' : 'RC rate'),
      h('span', { class: 'hd' }, actual ? 'Max deg/s' : 'Super rate'),
      h('span', { class: 'hd' }, 'Expo'),
    );
    const summary = h('span', { class: 'help' });
    const refresh = (): void => {
      summary.textContent = `Full stick gives roll ${Math.round(maxRate(r.roll, r.type))}, pitch ${Math.round(maxRate(r.pitch, r.type))}, yaw ${Math.round(maxRate(r.yaw, r.type))} degrees per second.`;
    };
    for (const axis of ['roll', 'pitch', 'yaw'] as const) {
      grid.append(h('span', null, axis[0]!.toUpperCase() + axis.slice(1)));
      for (const key of ['a', 'b', 'expo'] as const) {
        const limits = key === 'expo' ? [0, 1, 0.01] : actual ? (key === 'a' ? [10, 500, 5] : [50, 2000, 10]) : key === 'a' ? [0.1, 2.55, 0.01] : [0, 0.99, 0.01];
        const input = h('input', {
          type: 'number',
          'aria-label': `${axis} ${key === 'a' ? (actual ? 'centre sensitivity' : 'RC rate') : key === 'b' ? (actual ? 'maximum rate' : 'super rate') : 'expo'}`,
          min: limits[0],
          max: limits[1],
          step: limits[2],
          value: r[axis][key],
          onchange: () => {
            const v = Number(input.value);
            if (!Number.isFinite(v)) return;
            r[axis][key] = Math.min(limits[1]!, Math.max(limits[0]!, v));
            // In Actual rates the maximum can never be below the centre sensitivity.
            if (actual && r[axis].b < r[axis].a) r[axis].b = r[axis].a;
            input.value = String(r[axis][key]);
            refresh();
            changed();
          },
        });
        grid.append(input);
      }
    }
    refresh();
    const set = (p: RatesProfile): void => {
      settings.rates = cloneRates(p);
      changed();
      render();
    };
    const text = h('textarea', { placeholder: 'Paste the output of "diff" or "dump" from the Betaflight CLI here', 'aria-label': 'Betaflight CLI text', spellcheck: 'false' });
    const note = h('div', { class: 'note plain', hidden: true });
    wrap.append(
      selectField(
        'Rates type',
        'Actual is the Betaflight default since 4.3. Use the same type and numbers as your quad.',
        [
          ['actual', 'Actual'],
          ['betaflight', 'Betaflight'],
        ],
        r.type,
        (v) => set(v === 'betaflight' ? BETAFLIGHT_TYPE_DEFAULT : DEFAULT_RATES),
      ),
      grid,
      summary,
      h('div', { class: 'actions' }, btn('Betaflight defaults', () => set(DEFAULT_RATES)), btn('Gentle', () => set(BEGINNER_RATES))),
      text,
      h(
        'div',
        { class: 'actions' },
        btn('Import rates from Betaflight', () => {
          const res = importBetaflightRates(text.value);
          note.hidden = false;
          if (!res) {
            note.textContent = 'No rate settings were found in that text. Paste the lines that start with "set", for example "set roll_srate = 67".';
            return;
          }
          settings.rates = cloneRates(res.profile);
          changed();
          const msg = `Read ${res.found.length} settings. ${res.warnings.join(' ')}`;
          render();
          const shown = wrap.querySelector('.note');
          if (shown instanceof HTMLElement) {
            shown.hidden = false;
            shown.textContent = msg;
          }
        }),
      ),
      note,
    );
  };
  render();
  return wrap;
}

// ------------------------------------------------------------------ settings

export function settingsScreen(settings: Settings, a: { changed(): void; close(): void; resetProgress(): void }): HTMLElement {
  const ch = a.changed;
  let armedReset = false;
  const resetBtn = btn('Erase all progress', () => {
    if (!armedReset) {
      armedReset = true;
      resetBtn.firstElementChild!.textContent = 'Press again to erase medals and ghosts';
      return;
    }
    a.resetProgress();
    armedReset = false;
    resetBtn.firstElementChild!.textContent = 'Progress erased';
  });
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card wide' },
      h('header', null, h('span', { class: 'label' }, 'Settings'), h('h2', null, 'Make the simulator match your quad')),
      h(
        'div',
        { class: 'grid2' },
        h(
          'fieldset',
          null,
          h('legend', null, 'Rates and throttle'),
          ratesEditor(settings, ch),
          rangeField(
            'Throttle limit',
            'Caps full throttle, like the throttle limit in Betaflight. A lower limit tames a powerful quad while you learn; set it to what your quad uses.',
            40,
            100,
            5,
            settings.throttleLimit,
            (v) => `${v}%`,
            (v) => {
              settings.throttleLimit = v;
              ch();
            },
          ),
          rangeField(
            'Throttle curve',
            'Flattens the manual throttle around the hover point, like throttle expo in Betaflight, so small stick movements make small changes in height. 0 is a straight line. Not used in Easy.',
            0,
            90,
            5,
            settings.throttleExpo,
            (v) => `${v}%`,
            (v) => {
              settings.throttleExpo = v;
              ch();
            },
          ),
        ),
        h(
          'div',
          { style: 'display:flex;flex-direction:column;gap:24px' },
          h(
            'fieldset',
            null,
            h('legend', null, 'Camera'),
            selectField(
              'View',
              'First person is through the drone\'s camera, as FPV is flown. Third person follows behind so you can see the drone. C switches in flight.',
              [
                ['fpv', 'First person (FPV)'],
                ['chase', 'Third person'],
              ],
              settings.camera,
              (v) => {
                settings.camera = v === 'chase' ? 'chase' : 'fpv';
                ch();
              },
            ),
            rangeField('Camera tilt', 'Start at 10 to 15 degrees. More tilt means you must fly faster to see where you are going.', 0, 60, 1, settings.cameraTilt, (v) => `${v} deg`, (v) => {
              settings.cameraTilt = v;
              ch();
            }),
            rangeField('Field of view', 'How wide the lens sees, side to side.', 90, 170, 1, settings.fov, (v) => `${v} deg`, (v) => {
              settings.fov = v;
              ch();
            }),
            rangeField('Lens curve', '0 is a flat image. Higher bends the edges like a real FPV lens.', 0, 1, 0.05, settings.fisheye, (v) => v.toFixed(2), (v) => {
              settings.fisheye = v;
              ch();
            }),
            selectField(
              'Video delay',
              'Adds the delay of a real video link on top of your screen and browser. Off is the right choice on most setups.',
              [
                ['0', 'Off'],
                ['20', '20 ms (analog)'],
                ['28', '28 ms (digital, low latency)'],
                ['44', '44 ms (digital, 60 fps)'],
              ],
              String(settings.linkDelay),
              (v) => {
                settings.linkDelay = Number(v);
                ch();
              },
            ),
          ),
          h(
            'fieldset',
            null,
            h('legend', null, 'Graphics and sound'),
            selectField(
              'Quality',
              'Frame rate matters more than detail. If the counter in flight is under 60, go lower. High needs a dedicated graphics card.',
              [
                ['low', 'Low'],
                ['medium', 'Medium'],
                ['high', 'High'],
              ],
              settings.quality,
              (v) => {
                settings.quality = v as Settings['quality'];
                settings.autoQuality = false;
                ch();
              },
            ),
            selectField('Sky', '', Object.entries(SKY_PRESETS).map(([k, p]) => [k, p.name] as [string, string]), settings.sky, (v) => {
              settings.sky = v;
              ch();
            }),
            checkField('Motor sound', 'Motor pitch tells you what the throttle is doing.', settings.sound, (v) => {
              settings.sound = v;
              ch();
            }),
            rangeField('Volume', '', 0, 1, 0.05, settings.volume, (v) => `${Math.round(v * 100)}%`, (v) => {
              settings.volume = v;
              ch();
            }),
            checkField('Show sticks in flight', 'Useful for reviewing what your thumbs did.', settings.showSticks, (v) => {
              settings.showSticks = v;
              ch();
            }),
            checkField('Scenes before and after an operation', 'A look at the route before the launch, and the best moments again afterwards. Any key skips one.', settings.scenes, (v) => {
              settings.scenes = v;
              ch();
            }),
          ),
        ),
      ),
      h('div', { class: 'actions' }, btn('Done', a.close, { primary: true, small: 'Esc' }), resetBtn),
    ),
  );
}

// ------------------------------------------------------------------ free flight

/** The build that will be flown, with the way to change it. */
function aircraftBlock(aircraft: { name: string; detail: string; caution?: string }, workshop: (() => void) | null, beside = false): HTMLElement {
  return h(
    'div',
    { class: beside ? 'aircraft beside' : 'aircraft' },
    h('div', null, h('b', null, aircraft.name), h('div', { class: 'detail' }, aircraft.detail), aircraft.caution ? h('div', { class: 'detail caution' }, aircraft.caution) : null),
    workshop ? btn('Workshop', workshop, { compact: true }) : null,
  );
}

export function freeFlightScreen(
  settings: Settings,
  a: { changed(): void; fly(): void; back(): void; workshop: (() => void) | null },
  /** The build from the workshop that will be flown. */
  aircraft: { name: string; detail: string },
  /** What the free flight just ended earned the airframe, if anything. */
  earned: HTMLElement | null = null,
): HTMLElement {
  const ch = a.changed;
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card' },
      h('header', null, h('span', { class: 'label' }, 'Free flight'), h('h2', null, 'Brackenfield valley'), h('p', null, 'No task and no score. Explore the field, the woods, the road and the ruined village.')),
      h(
        'div',
        { class: 'grid2' },
        h(
          'fieldset',
          null,
          h('legend', null, 'Quad'),
          aircraftBlock(aircraft, a.workshop),
          selectField(
            'Flight assist',
            'Easy holds its height and levels itself. Full acro is how real FPV quads are flown.',
            ASSIST_ORDER.map((k) => [k, ASSIST_INFO[k].label] as [string, string]),
            settings.freeAssist,
            (v) => {
              settings.freeAssist = v as Assist;
              ch();
            },
          ),
        ),
        h(
          'fieldset',
          null,
          h('legend', null, 'Conditions'),
          selectField(
            'View',
            'First person is through the drone\'s camera, as FPV is flown. Third person follows behind so you can see the drone. C switches in flight.',
            [
              ['fpv', 'First person (FPV)'],
              ['chase', 'Third person'],
            ],
            settings.camera,
            (v) => {
              settings.camera = v === 'chase' ? 'chase' : 'fpv';
              ch();
            },
          ),
          selectField(
            'Start at',
            'The field is open and safe. The others put you straight into the ruins.',
            [
              ['field', 'The flying field'],
              ['village', 'South of the village'],
              ['road', 'The road, west of the village'],
              ['roadblock', 'Beside the road block'],
            ],
            settings.freeStart,
            (v) => {
              settings.freeStart = v;
              ch();
            },
          ),
          rangeField('Wind', 'Gusty above 10 km/h.', 0, 12, 0.5, settings.freeWind, (v) => `${Math.round(v * 3.6)} km/h`, (v) => {
            settings.freeWind = v;
            ch();
          }),
          checkField('Battery runs down', 'Voltage sags under throttle and the pack empties in a few minutes.', settings.freeBattery, (v) => {
            settings.freeBattery = v;
            ch();
          }),
        ),
      ),
      earned,
      h('div', { class: 'actions' }, btn('Fly', a.fly, { primary: true, small: 'Enter' }), btn('Back', a.back, { quiet: true, small: 'Esc' })),
    ),
  );
}

// ------------------------------------------------------------------ real-world checklist

const CHECKLIST: { title: string; items: string[] }[] = [
  {
    title: 'In the simulator',
    items: [
      'Pass the checkride at the end of the flight school: no tilt limit, no resets.',
      'Experienced pilots commonly advise at least 5 to 10 hours of simulator time before a first real flight. Hours alone are not the test; being able to repeat the drills is.',
      'Fly with the radio you will use at the field, and copy the rates from your quad into Settings so the sticks feel the same.',
      'Start with 10 to 15 degrees of camera tilt, in the simulator and on the quad.',
    ],
  },
  {
    title: 'On the bench, props off',
    items: [
      'In the Betaflight receiver tab, check that each stick moves the right channel in the right direction.',
      'Put arming on a switch you can reach without letting go of the sticks.',
      'Test failsafe: arm with the props off, switch the radio off, and check the motors stop.',
      'Set the OSD to show battery voltage per cell and flight time.',
    ],
  },
  {
    title: 'At the field',
    items: [
      'Check the rules where you live before you go. Many countries require registration, a test or both, and limit where and how high you may fly.',
      'Choose an open space well away from people, roads and animals. Bring someone to watch the sky while you are in goggles if your rules require a spotter.',
      'Fit the props last. Put the quad down, step back, throttle fully down, then arm.',
      'Fly the same drills as stages 1 to 3: hover, out and back, gentle circuits both ways. Leave tricks for a later pack.',
    ],
  },
  {
    title: 'Battery and crashes',
    items: [
      'Land when the OSD shows about 3.5 volts per cell. Do not fly below 3.3 volts per cell.',
      'After a crash, disarm at once, before you walk over.',
      'Check props, arms and the battery before you fly again. A dented or swollen LiPo must not be charged or flown.',
      'Charge LiPos with a balance charger on a surface that cannot burn, and stay with them while they charge.',
    ],
  },
];

export function checklistScreen(a: { back(): void }): HTMLElement {
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card wide' },
      h(
        'header',
        null,
        h('span', { class: 'label' }, 'Checklist'),
        h('h2', null, 'Before your first real pack'),
        h('p', null, 'The simulator trains your hands. These are the things it cannot do for you.'),
      ),
      h('div', { class: 'grid2' }, ...CHECKLIST.map((s) => h('section', { style: 'display:flex;flex-direction:column;gap:8px' }, h('h3', null, s.title), h('ul', null, ...s.items.map((i) => h('li', null, i)))))),
      h('p', { class: 'note plain' }, 'General guidance, not legal advice. Rules and safe distances differ from country to country.'),
      h('div', { class: 'actions' }, btn('Back', a.back, { primary: true, small: 'Esc' })),
    ),
  );
}

// ------------------------------------------------------------------ controller setup

/**
 * Controller setup: shows the raw axes, runs the "move this stick" wizard and
 * lets the pilot check the result before saving. Needs `update` every frame.
 */
export class SetupScreen {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly axesBox: HTMLElement;
  private axisRows: { mark: HTMLElement; value: HTMLElement }[] = [];
  private axesShown = -1;
  private wizard: MappingWizard | null = null;
  private pending: InputProfile | null = null;
  private mode: 'idle' | 'wizard' | 'check' = 'idle';
  private lastStep = '';
  private lastDevice: string | null | undefined = undefined;
  private lastBlocked = false;
  private progressBar: HTMLElement | null = null;
  private dotL: HTMLElement | null = null;
  private dotR: HTMLElement | null = null;
  private armLamp: HTMLElement | null = null;
  private readonly test: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };

  constructor(
    private readonly input: InputManager,
    private readonly a: { close(): void },
  ) {
    this.body = h('div', { style: 'display:flex;flex-direction:column;gap:16px' });
    this.axesBox = h('div', { class: 'axes' });
    this.el = h(
      'div',
      { class: 'screen centered' },
      h(
        'div',
        { class: 'card' },
        h(
          'header',
          null,
          h('span', { class: 'label' }, 'Controller setup'),
          h('h2', null, 'Teach the simulator your sticks'),
          h('p', null, 'A real radio over USB is the point of a trainer: your thumbs learn the same gimbals you will fly with. A gamepad works for a first try.'),
        ),
        this.body,
        h('h3', null, 'What the browser sees'),
        this.axesBox,
      ),
    );
    this.renderIdle();
  }

  private device(): Gamepad | null {
    return this.input.activeDevice();
  }

  private renderIdle(): void {
    this.mode = 'idle';
    this.wizard = null;
    this.pending = null;
    clear(this.body);
    const pad = this.device();
    this.lastDevice = pad ? pad.id : null;
    this.lastBlocked = this.input.blocked;
    const devices = this.input.devices();
    if (this.input.blocked) {
      this.body.append(
        h(
          'div',
          { class: 'status warn' },
          h('b', null, 'Controllers are blocked here. '),
          'The browser does not let an embedded page read a radio or gamepad. Open the game in its own tab and come back to this screen.',
        ),
      );
    } else if (!pad) {
      this.body.append(
        h(
          'div',
          { class: 'status warn' },
          h('b', null, 'No controller found. '),
          'Plug the radio in by USB and choose joystick mode when it asks (on EdgeTX: "USB Joystick (HID)"). Then move a stick or press a button: browsers only show a controller after it has been used.',
        ),
      );
    } else {
      const saved = this.input.profileFor(pad.id);
      const standard = pad.mapping === 'standard';
      this.body.append(
        h(
          'div',
          { class: `status ${saved || standard ? 'ok' : 'warn'}` },
          h('b', null, deviceLabel(pad.id)),
          saved
            ? ` has a saved setup (${saved.throttleMode === 'full' ? 'full-travel throttle' : 'centre-up throttle'}).`
            : standard
              ? ' is a standard gamepad and works without setup: left stick throttle and yaw, right stick pitch and roll. Throttle is centre-up.'
              : ' needs setting up. Radios do not report which axis is which, so the simulator has to watch you move each stick.',
        ),
      );
      if (devices.length > 1) {
        const sel = h(
          'select',
          {
            'aria-label': 'Controller',
            onchange: () => {
              this.input.preferred = Number(sel.value);
              this.renderIdle();
            },
          },
          ...devices.map((d) => h('option', { value: d.index, selected: d.index === pad.index }, deviceLabel(d.id))),
        );
        this.body.append(h('div', { class: 'field' }, h('label', null, 'Controller'), sel));
      }
    }
    this.body.append(
      h(
        'div',
        { class: 'actions' },
        btn(pad && this.input.profileFor(pad.id) ? 'Run setup again' : 'Start setup', () => this.startWizard(), { primary: true, disabled: !pad }),
        pad && this.input.profileFor(pad.id)
          ? btn('Forget this setup', () => {
              this.input.forgetProfile(pad.id);
              this.renderIdle();
            })
          : null,
        btn('Back', this.a.close, { quiet: true, small: 'Esc' }),
      ),
    );
  }

  private startWizard(): void {
    const pad = this.device();
    if (!pad) return;
    this.wizard = new MappingWizard(pad.id);
    this.mode = 'wizard';
    this.lastStep = '';
  }

  private renderWizardStep(): void {
    const w = this.wizard;
    if (!w) return;
    clear(this.body);
    const prompt = WIZARD_PROMPTS[w.step];
    this.progressBar = h('i');
    const order = ['sweep', 'rest', 'throttle', 'yaw', 'pitch', 'roll', 'arm'];
    this.body.append(
      h('span', { class: 'label' }, `Step ${order.indexOf(w.step) + 1} of ${order.length}`),
      h('h2', { style: 'font-size:22px' }, prompt.title),
      h('p', null, prompt.body),
      h('div', { class: 'progress' }, this.progressBar),
      h(
        'div',
        { class: 'actions' },
        w.step === 'arm' ? btn('Skip, I will arm with Enter', () => w.skip()) : null,
        btn('Cancel', () => this.renderIdle(), { quiet: true }),
      ),
    );
  }

  private renderCheck(): void {
    this.mode = 'check';
    clear(this.body);
    const p = this.pending;
    if (!p) return;
    this.dotL = h('i');
    this.dotR = h('i');
    this.armLamp = h('span', { class: 'medal', style: 'align-self:flex-start' }, 'Arm off');
    const prompt = WIZARD_PROMPTS.done;
    this.body.append(
      h('h2', { style: 'font-size:22px' }, prompt.title),
      h('p', null, prompt.body),
      h('div', { class: 'stickpair' }, h('div', { class: 'stickbox' }, this.dotL), h('div', { class: 'stickbox' }, this.dotR), p.arm ? this.armLamp : null),
      h(
        'p',
        { class: 'note plain' },
        p.throttleMode === 'full'
          ? 'Throttle uses the whole stick travel, as on a radio: bottom is zero. No deadzone is applied.'
          : 'Throttle is centre-up because this stick springs back to the middle: centre is zero, fully up is full throttle. A small deadzone is applied.',
      ),
      h(
        'div',
        { class: 'actions' },
        btn('Save', () => {
          this.input.saveProfile(p);
          this.renderIdle();
        }, { primary: true }),
        btn(p.throttleMode === 'full' ? 'My throttle springs back' : 'My throttle stays where I leave it', () => {
          const full = p.throttleMode !== 'full';
          const t = p.axes.throttle;
          p.throttleMode = full ? 'full' : 'centerUp';
          p.deadzone = full ? 0 : 0.06;
          if (!full) t.center = (t.hi + t.lo) / 2;
          this.renderCheck();
        }),
        btn('Run again', () => this.startWizard()),
        btn('Cancel', () => this.renderIdle(), { quiet: true }),
      ),
    );
  }

  /** Call once per frame while the screen is shown. */
  update(dt: number): void {
    const axes = this.input.rawAxes;
    const buttons = this.input.rawButtons;

    // Raw axis bars
    if (this.axesShown !== axes.length) {
      this.axesShown = axes.length;
      clear(this.axesBox);
      this.axisRows = [];
      if (axes.length === 0) this.axesBox.append(h('span', null, 'Nothing yet'));
      for (let i = 0; i < axes.length; i++) {
        const mark = h('i');
        const value = h('span', { class: 'num' }, '0.00');
        this.axesBox.append(h('span', null, `Axis ${i}`), h('div', { class: 'bar' }, mark), value);
        this.axisRows.push({ mark, value });
      }
    }
    for (let i = 0; i < axes.length; i++) {
      const v = axes[i] ?? 0;
      const row = this.axisRows[i]!;
      row.mark.style.left = `${Math.max(0, Math.min(100, (v + 1) * 50))}%`;
      row.value.textContent = (v >= 0 ? ' ' : '') + v.toFixed(2);
    }

    if (this.mode === 'idle') {
      const pad = this.device();
      const id = pad ? pad.id : null;
      if (id !== this.lastDevice || this.input.blocked !== this.lastBlocked) this.renderIdle();
      return;
    }
    if (this.mode === 'wizard' && this.wizard) {
      const w = this.wizard;
      if (!this.device()) {
        this.renderIdle();
        return;
      }
      w.update(dt, axes, buttons);
      if (w.step !== this.lastStep) {
        this.lastStep = w.step;
        if (w.step === 'done') {
          this.pending = w.result();
          if (this.pending) this.renderCheck();
          else this.renderIdle();
          return;
        }
        this.renderWizardStep();
      }
      if (this.progressBar) this.progressBar.style.width = `${Math.round(w.progress * 100)}%`;
      return;
    }
    if (this.mode === 'check' && this.pending) {
      const s = sticksFromProfile(this.pending, axes, this.test);
      if (this.dotL && this.dotR) {
        this.dotL.style.left = `${50 + s.yaw * 46}%`;
        this.dotL.style.top = `${96 - s.throttle * 92}%`;
        this.dotR.style.left = `${50 + s.roll * 46}%`;
        this.dotR.style.top = `${50 - s.pitch * 46}%`;
      }
      const arm = this.pending.arm;
      if (arm && this.armLamp) {
        const on = arm.kind === 'button' ? (buttons[arm.index]?.pressed ?? false) : arm.onAbove ? (axes[arm.index] ?? 0) > arm.threshold : (axes[arm.index] ?? 0) < arm.threshold;
        this.armLamp.textContent = on ? 'Arm on' : 'Arm off';
        this.armLamp.className = `medal${on ? ' gold' : ''}`;
      }
    }
  }
}
