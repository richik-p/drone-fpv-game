/**
 * The pilot name screen and the leaderboard.
 *
 * A pilot name is the whole account: no email, no password. Nobody flies
 * before giving one (the gate), and every flight under it is recorded and sent
 * to the study. The gate says so before anything is typed.
 */

import { AIRFRAMES, type AirframeId } from '../sim/parts';
import { NAME_RULE, type GateMode, type GateResult } from '../telemetry/gate';
import './pilot.css';
import { clock, h, TextCell } from './dom';
import { btn, pageHead } from './screens';

export interface PilotActions {
  /** Give the name up here and go back to the gate. */
  change(): void;
  back(): void;
}

/** What a visitor is told before anything of theirs is recorded. One wording, wherever it is shown. */
const RECORDING_NOTICE =
  'Every flight is recorded under your pilot name (your controls and the path of the drone) and sent to a research study, and your best scores appear on a public leaderboard. Do not use your real name.';

/** Who is flying, and the way to be someone else. */
export function pilotScreen(current: string | null, a: PilotActions): HTMLElement {
  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card', style: 'width:min(560px,100%)' },
      h('header', null, h('span', { class: 'label' }, 'Pilot'), h('h2', null, current ? `Flying as ${current}` : 'Not recording')),
      current
        ? h('p', { class: 'note' }, RECORDING_NOTICE)
        : h('p', { class: 'note' }, 'The flight database could not be reached when the game started, so nothing on this visit is recorded or sent. Enter a pilot name to record your flights.'),
      current ? h('p', null, 'The name is your whole account: enter the same one on any device to carry on.') : null,
      h(
        'div',
        { class: 'actions' },
        btn(current ? 'Change pilot' : 'Enter a pilot name', a.change, { primary: !current, small: current ? 'someone else is flying' : '' }),
        btn('Back', a.back, { quiet: true, small: 'Esc' }),
      ),
    ),
  );
}

export interface GateActions {
  /** Try to come in under this name, as a new pilot or a returning one. */
  enter(mode: GateMode, name: string): Promise<GateResult>;
  /** The name was accepted. */
  done(name: string): void;
  /** Fly without a name and without recording: offered only when the database cannot be reached. */
  unrecorded(): void;
}

/**
 * The door of the game: nobody flies before saying who they are. Two ways in,
 * kept apart: a new pilot takes a name nobody has; a returning pilot gives the
 * name they have.
 */
export function pilotGate(a: GateActions): HTMLElement {
  let mode: GateMode = 'create';
  let busy = false;
  const input = h('input', {
    type: 'text',
    class: 'pilot-input',
    maxlength: '20',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'pilot name',
    'aria-label': 'Pilot name',
    'data-autofocus': '',
  });
  const status = new TextCell(h('p', { class: 'pilot-status', role: 'status' }));
  const hint = h('p', null);
  const tabs = h('div', { class: 'seg gate-modes', role: 'radiogroup', 'aria-label': 'New or returning pilot' });
  const go = btn('Create and start', () => submit(), { primary: true, small: 'Enter' });
  const offline = h('div', { class: 'actions gate-offline', hidden: true }, btn('Fly without recording', a.unrecorded, { small: 'nothing is saved or sent' }));

  const draw = (): void => {
    tabs.replaceChildren(
      ...(
        [
          ['create', 'New pilot'],
          ['login', 'I already have a name'],
        ] as const
      ).map(([value, label]) =>
        h(
          'button',
          {
            class: `tab${value === mode ? ' on' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': value === mode,
            'data-mode': value,
            onclick: () => {
              if (busy || value === mode) return;
              mode = value;
              status.set('');
              status.el.classList.remove('bad');
              draw();
              input.focus();
            },
          },
          label,
        ),
      ),
    );
    hint.textContent = mode === 'create' ? 'Pick a name nobody has. It is your whole account: no email, no password.' : 'Enter the name you chose before, on this device or any other.';
    const label = go.querySelector('span');
    if (label) label.textContent = mode === 'create' ? 'Create and start' : 'Continue';
  };

  const submit = (): void => {
    if (busy) return;
    busy = true;
    status.el.classList.remove('bad');
    status.set('Checking...');
    void a.enter(mode, input.value).then((r) => {
      busy = false;
      status.el.classList.toggle('bad', !r.ok);
      status.set(r.text);
      if (r.ok) {
        // Long enough to read the welcome, short enough not to be a wait.
        busy = true;
        window.setTimeout(() => a.done(r.name), 900);
        return;
      }
      offline.hidden = r.unreachable !== true;
      input.focus();
      input.select();
    });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  draw();

  return h(
    'div',
    { class: 'screen centered gate' },
    h(
      'div',
      { class: 'card', style: 'width:min(600px,100%)' },
      h('header', null, h('span', { class: 'label' }, 'Before you fly'), h('h2', null, 'Who is flying?')),
      // The one thing a visitor must be told before anything is recorded.
      h('p', { class: 'note' }, RECORDING_NOTICE),
      tabs,
      hint,
      h('div', { class: 'pilot-row' }, input, go),
      h('p', { class: 'help' }, NAME_RULE),
      status.el,
      offline,
    ),
  );
}

export interface LeaderEntry {
  username: string;
  score: number;
  stars: number | null;
  time: number | null;
  assist: string | null;
  /** The aircraft, as the database names it; absent when it does not say. */
  quad?: string | null;
}

/** An aircraft code in words: "Freestyle 5″", "Racer 5″, built". Empty when it is not known. */
export function aircraftName(quad: string | null | undefined): string {
  if (!quad) return '';
  if (quad === 'whoop') return AIRFRAMES.whoop75.name;
  const [airframe, build] = quad.split('-');
  const af = AIRFRAMES[airframe as AirframeId];
  if (!af) return '';
  return build ? `${af.name}, built` : af.name;
}

export class LeaderboardScreen {
  readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private readonly select: HTMLSelectElement;
  private readonly boards: HTMLElement | null;

  /**
   * @param tasks  the operations, in campaign order
   * @param pilot  the name to pick out in the table, or null
   */
  constructor(
    tasks: { id: string; label: string }[],
    selected: string,
    private readonly pilot: string | null,
    private readonly assists: Record<string, string>,
    a: { task(id: string): void; back(): void; board?(stockOnly: boolean): void },
    stockOnly = false,
  ) {
    this.select = h('select', { class: 'lb-select', 'aria-label': 'Operation' }, ...tasks.map((t) => h('option', { value: t.id, selected: t.id === selected }, t.label)));
    this.select.addEventListener('change', () => a.task(this.select.value));
    this.body = h('div', { class: 'lb-body' });
    // Two boards: every aircraft, or only the stock five-inch that every pilot has.
    const boards = h('div', { class: 'seg lb-boards', role: 'radiogroup', 'aria-label': 'Aircraft' });
    const draw = (stock: boolean): void => {
      boards.replaceChildren(
        ...(
          [
            [false, 'Any aircraft'],
            [true, 'Stock five-inch only'],
          ] as const
        ).map(([value, label]) =>
          h(
            'button',
            {
              class: `tab${value === stock ? ' on' : ''}`,
              type: 'button',
              role: 'radio',
              'aria-checked': value === stock,
              onclick: () => {
                if (value === stock) return;
                draw(value);
                a.board?.(value);
              },
            },
            label,
          ),
        ),
      );
    };
    draw(stockOnly);
    this.boards = a.board ? boards : null;
    this.el = h(
      'div',
      { class: 'screen page' },
      h(
        'div',
        { class: 'page-col' },
        pageHead('Best flight of each pilot', 'Leaderboard', pilot ? `Pilot ${pilot}` : 'Not recording', a.back),
        this.select,
        this.boards,
        this.body,
      ),
    );
    this.loading();
  }

  loading(): void {
    this.body.replaceChildren(h('p', { class: 'label' }, 'Loading...'));
  }

  fail(text: string): void {
    this.body.replaceChildren(h('p', { class: 'note plain' }, text));
  }

  show(rows: LeaderEntry[]): void {
    if (rows.length === 0) {
      this.body.replaceChildren(h('p', { class: 'note plain' }, 'Nobody has completed this operation under a pilot name yet.'));
      return;
    }
    const mine = this.pilot !== null && rows.some((r) => r.username === this.pilot);
    // A database that does not publish the aircraft yet: the column is left out, not shown empty.
    const aircraft = rows.some((r) => r.quad);
    const table = h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'metrics lb' },
          h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Pilot'), h('th', { class: 'num' }, 'Score'), h('th', null, 'Stars'), h('th', { class: 'num' }, 'Time'), h('th', null, 'Assist'), aircraft ? h('th', null, 'Aircraft') : null)),
          h(
            'tbody',
            null,
            ...rows.map((r, i) =>
              h(
                'tr',
                { class: r.username === this.pilot ? 'me' : '' },
                h('td', { class: 'num' }, String(i + 1)),
                h('td', null, r.username),
                h('td', { class: 'num' }, String(r.score)),
                h('td', null, r.stars === null ? '' : '★'.repeat(Math.max(0, Math.min(3, r.stars)))),
                h('td', { class: 'num' }, r.time === null ? '' : clock(r.time)),
                h('td', null, r.assist ? (this.assists[r.assist] ?? r.assist) : ''),
                aircraft ? h('td', null, aircraftName(r.quad)) : null,
              ),
            ),
          ),
        ),
      );
    this.body.replaceChildren(table);
    if (this.pilot !== null && !mine) this.body.append(h('p', { class: 'label' }, `No completed flight by ${this.pilot} on this operation yet.`));
  }
}
