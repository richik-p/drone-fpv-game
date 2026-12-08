/**
 * The pilot name screen and the leaderboard.
 *
 * A pilot name is the whole account: no email, no password. Flights flown
 * under a name are recorded and sent to the study; without one, nothing is.
 */

import { AIRFRAMES, type AirframeId } from '../sim/parts';
import './pilot.css';
import { clock, h, TextCell } from './dom';
import { btn, pageHead } from './screens';

export interface PilotActions {
  /** Take this name. Resolves with a line to show: a welcome, or why not. */
  save(name: string): Promise<{ ok: boolean; text: string }>;
  signOut(): void;
  back(): void;
}

export function pilotScreen(current: string | null, a: PilotActions): HTMLElement {
  const input = h('input', {
    type: 'text',
    class: 'pilot-input',
    maxlength: '20',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'pilot name',
    value: current ?? '',
    'aria-label': 'Pilot name',
    'data-autofocus': '',
  });
  const status = new TextCell(h('p', { class: 'pilot-status', role: 'status' }));
  let busy = false;
  const submit = (): void => {
    if (busy) return;
    busy = true;
    status.el.classList.remove('bad');
    status.set('Checking...');
    void a.save(input.value).then((r) => {
      busy = false;
      status.el.classList.toggle('bad', !r.ok);
      status.set(r.text);
    });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
    else if (e.key === 'Escape') a.back();
  });

  return h(
    'div',
    { class: 'screen centered' },
    h(
      'div',
      { class: 'card', style: 'width:min(560px,100%)' },
      h('header', null, h('span', { class: 'label' }, 'Pilot'), h('h2', null, current ? `Flying as ${current}` : 'Choose a pilot name')),
      // The one thing a visitor must be told before anything is recorded.
      h(
        'p',
        { class: 'note' },
        'Flights you fly under a pilot name are recorded (your controls and the path of the drone) and sent to a research study, and your best scores appear on the public leaderboard. Without a name, nothing is recorded or sent.',
      ),
      h('p', null, 'The name is your whole account: type the same one on any device to carry on. Do not use your real name.'),
      h('div', { class: 'pilot-row' }, input, btn(current ? 'Change' : 'Start recording', submit, { primary: true, small: 'Enter' })),
      h('p', { class: 'help' }, '3 to 20 letters, digits, _ or -. Capitals are turned into small letters.'),
      status.el,
      h(
        'div',
        { class: 'actions' },
        current ? btn('Stop recording', a.signOut, { small: 'forget the name here' }) : null,
        btn('Back', a.back, { quiet: true, small: 'Esc' }),
      ),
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
