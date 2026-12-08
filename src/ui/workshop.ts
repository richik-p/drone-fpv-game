/**
 * The workshop screen: the drone on the bench in the middle, its nine slots
 * called out around it, the parts of the open slot on the left with what each
 * gains and costs, and the build's figures on the right, which show a change
 * before it is made. See specs/workshop-plan.md.
 *
 * The drone itself is drawn by the renderer behind this screen; the middle of
 * the screen is left clear for it.
 */

import type { UiSound } from '../audio/motors';
import type { Workshop, XpAward } from '../game/workshop';
import { BAR_HINTS, BAR_NAMES, BAR_ORDER, bench, compare, sheetRows, type BarId, type Bench, type Character, type SpecSheet } from '../sim/bench';
import { AIRFRAMES, AIRFRAME_ORDER, FINISHES, PARTS, SLOTS, SLOT_ORDER, partPerks, slotIsFixed, type AirframeId, type Build, type SlotId } from '../sim/parts';
import { h, svg, type Child } from './dom';
import './workshop.css';

/** What the workshop screen asks of the game around it. */
export interface WorkshopHost {
  workshop: Workshop;
  /** Put this build on the bench. Called whenever the shown build changes, previews included. */
  show(build: Build): void;
  /** Move the bench camera in on a slot's part; null for the whole drone. */
  focus(slot: SlotId | null): void;
  /** A part was fitted: a flourish on it. */
  pulse(slot: SlotId): void;
  /** Turn the drone by a drag (CSS pixels). */
  orbit(dx: number, dy: number): void;
  /** Wheel notches: negative moves in. */
  zoom(delta: number): void;
  /** Where a slot's part is on screen (CSS pixels from the top left). */
  anchor(slot: SlotId, out: { x: number; y: number; visible: boolean }): void;
  sound(kind: UiSound): void;
  /** Fly the current build in free flight. */
  testFlight(): void;
  back(): void;
}

// ---------------------------------------------------------------------------------- words and figures

/** Which side of the drone a slot's tag sits on. Fixed, so a tag never jumps as the drone turns. */
const TAGS_LEFT: SlotId[] = ['motors', 'props', 'arms', 'guard', 'battery'];
const TAGS_RIGHT: SlotId[] = ['video', 'aerial', 'avionics', 'payload'];

const CHARACTER_LINES: Record<Character, string> = {
  Calm: 'Gentle on the throttle. Easy to hold in a hover.',
  Lively: 'Answers quickly. Wants a steady thumb on the throttle.',
  Hot: 'A small move of the throttle is a big jump. Height hold on the Easy assist tames it.',
  'Very hot': 'The lightest touch of throttle sends it up. For pilots who want exactly that.',
};

const MINUS = '−';

function signed(d: number, digits: number): string {
  return `${d > 0 ? '+' : MINUS}${Math.abs(d).toFixed(digits)}`;
}

interface Figure {
  key: keyof SpecSheet;
  label: string;
  hint: string;
  /** +1: more is better. -1: less is better. */
  sense: 1 | -1;
  digits(v: number): number;
  unit: string;
  format(v: number): string;
}

/** The five figures shown beside the bars. */
const FIGURES: Figure[] = [
  { key: 'weight', label: 'Weight', hint: 'All-up weight: the sum of the parts.', sense: -1, digits: (v) => (v < 100 ? 1 : 0), unit: ' g', format: (v) => `${v < 100 ? v.toFixed(1) : Math.round(v)} g` },
  { key: 'twr', label: 'Thrust to weight', hint: 'Full throttle on a fresh pack, sag included.', sense: 1, digits: () => 1, unit: '', format: (v) => `${v.toFixed(1)} : 1` },
  { key: 'hoverMin', label: 'Hover time', hint: 'In still air, to the low-battery warning.', sense: 1, digits: () => 1, unit: ' min', format: (v) => `${v.toFixed(1)} min` },
  { key: 'topSpeed', label: 'Top speed', hint: 'Level flight, full throttle.', sense: 1, digits: () => 0, unit: ' km/h', format: (v) => `${Math.round(v)} km/h` },
  { key: 'range', label: 'Picture range', hint: 'Where the picture starts to break up, clear line of sight from the pad.', sense: 1, digits: () => 0, unit: ' m', format: (v) => `${Math.round(v)} m` },
];

function hex(colour: number): string {
  return `#${colour.toString(16).padStart(6, '0')}`;
}

function lockIcon(): SVGElement {
  return svg(
    'svg',
    { viewBox: '0 0 12 14', width: 10, height: 12, class: 'ws-lock', 'aria-hidden': 'true' },
    svg('path', { d: 'M3.2 6V4.2a2.8 2.8 0 0 1 5.6 0V6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
    svg('rect', { x: 1.5, y: 6, width: 9, height: 7, rx: 1, fill: 'currentColor' }),
  );
}

function button(label: Child, onClick: () => void, opts: { primary?: boolean; quiet?: boolean; compact?: boolean; small?: string; cls?: string; title?: string } = {}): HTMLButtonElement {
  return h(
    'button',
    { class: `btn${opts.primary ? ' primary' : ''}${opts.quiet ? ' quiet' : ''}${opts.compact ? ' sm' : ''}${opts.cls ? ` ${opts.cls}` : ''}`, type: 'button', onclick: onClick, title: opts.title },
    h('span', null, label),
    opts.small ? h('small', null, opts.small) : null,
  );
}

/** Replace an element's children, leaving out the ones that are not there. */
function put(el: Element, ...children: (Node | null)[]): void {
  el.replaceChildren(...children.filter((c): c is Node => c !== null));
}

/** Play a short CSS animation on an element by putting a class on it, again if it is already there. */
function flash(el: Element, cls: string): void {
  el.classList.remove(cls);
  // Reading a layout property makes the browser notice the class went away, so the animation starts over.
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

// ---------------------------------------------------------------------------------- the screen

interface BarRow {
  fill: HTMLElement;
  gain: HTMLElement;
  loss: HTMLElement;
  num: HTMLElement;
  delta: HTMLElement;
}

interface FigureRow {
  value: HTMLElement;
  delta: HTMLElement;
}

interface TagLine {
  slot: SlotId;
  side: 'left' | 'right';
  tag: HTMLElement | null;
  path: SVGElement;
  dot: SVGElement;
  /** Where the line leaves its tag, in the stage's own pixels. */
  sx: number;
  sy: number;
  last: string;
}

type Menu = 'blueprints' | 'finish' | null;

export class WorkshopScreen {
  readonly root: HTMLElement;
  private readonly host: WorkshopHost;

  // ----- state
  private id: AirframeId;
  private open: SlotId | null = null;
  private sheetOpen = false;
  private menu: Menu = null;
  private preview: { slot: SlotId; part: string } | null = null;
  /** A locked airframe the pilot asked about: its requirement is shown until the next thing happens. */
  private lockedNote: AirframeId | null = null;
  private cur: Build;
  private curBench: Bench;
  private shownKey = '';
  private lastTick = 0;
  private layoutDirty = true;
  private stageLeft = 0;
  private stageTop = 0;
  private drag: { id: number; x: number; y: number } | null = null;

  // ----- skeleton
  private readonly top = h('header', { class: 'ws-top' });
  private readonly left = h('aside', { class: 'ws-dock ws-left', 'aria-label': 'Parts' });
  private readonly stage = h('div', { class: 'ws-stage', tabindex: '0', role: 'application', 'aria-label': 'The drone on the bench. Drag or use the arrow keys to turn it, scroll or use plus and minus to zoom.' });
  private readonly right = h('aside', { class: 'ws-dock ws-right', 'aria-label': 'Build figures' });
  private readonly bottom = h('footer', { class: 'ws-bottom' });
  private readonly caption = h('p', { class: 'ws-caption' });
  private readonly tagsLeft = h('div', { class: 'ws-tags ws-tags-left' });
  private readonly tagsRight = h('div', { class: 'ws-tags ws-tags-right' });
  private readonly linesSvg = svg('svg', { class: 'ws-lines', 'aria-hidden': 'true' });
  private readonly lines: TagLine[] = [];

  // ----- the right dock, built once
  private readonly nameInput = h('input', { class: 'ws-name', type: 'text', maxlength: '18', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Build name', title: 'Click to rename this build' });
  private readonly frameName = h('span', { class: 'label' });
  private readonly characterWord = h('b', { class: 'ws-char-word' });
  private readonly characterLine = h('span', { class: 'ws-char-line' });
  private readonly bars = {} as Record<BarId, BarRow>;
  private readonly figures: FigureRow[] = [];
  private readonly meters = h('div', { class: 'ws-meters' });
  private readonly sheet = h('dl', { class: 'ws-sheet' });
  private readonly sheetToggle: HTMLButtonElement;

  private readonly anchorOut = { x: 0, y: 0, visible: false };
  private readonly onResize = (): void => {
    this.layoutDirty = true;
  };

  constructor(host: WorkshopHost) {
    this.host = host;
    this.id = host.workshop.airframe;
    this.cur = host.workshop.build(this.id);
    this.curBench = bench(this.cur);
    this.sheetToggle = button('Spec sheet', () => this.toggleSheet(), { compact: true, quiet: true, cls: 'ws-sheet-toggle' });

    for (const slot of SLOT_ORDER) {
      const path = svg('path', { class: 'ws-line', fill: 'none' });
      const dot = svg('circle', { class: 'ws-line-dot', r: 3 });
      this.linesSvg.append(path, dot);
      this.lines.push({ slot, side: TAGS_LEFT.includes(slot) ? 'left' : 'right', tag: null, path, dot, sx: 0, sy: 0, last: '' });
    }
    this.stage.append(this.linesSvg, this.caption, this.tagsLeft, this.tagsRight, h('p', { class: 'ws-hint' }, 'Drag to turn · scroll to zoom'));
    this.buildRight();
    this.root = h('div', { class: 'screen workshop' }, this.top, this.left, this.stage, this.right, this.bottom);
    this.listen();
    this.refresh();
  }

  /** Called every frame while the screen is up: keeps the callouts on their parts. */
  frame(): void {
    if (!this.root.isConnected) return;
    if (this.layoutDirty) this.measure();
    const out = this.anchorOut;
    for (const line of this.lines) {
      if (!line.tag) continue;
      this.host.anchor(line.slot, out);
      const ax = Math.round((out.x - this.stageLeft) * 2) / 2;
      const ay = Math.round((out.y - this.stageTop) * 2) / 2;
      const key = `${ax},${ay},${out.visible ? 1 : 0}`;
      if (key === line.last) continue;
      line.last = key;
      // A short level stub out of the tag, then straight to the part.
      const stub = line.side === 'left' ? 16 : -16;
      line.path.setAttribute('d', `M${line.sx} ${line.sy}H${line.sx + stub}L${ax} ${ay}`);
      line.dot.setAttribute('cx', String(ax));
      line.dot.setAttribute('cy', String(ay));
      line.path.classList.toggle('hidden', !out.visible);
      line.dot.classList.toggle('hidden', !out.visible);
    }
  }

  /** Draw again from the store: on entry, and after anything outside the screen changed it. */
  refresh(): void {
    const w = this.host.workshop;
    this.id = w.airframe;
    if (this.open && slotIsFixed(this.id, this.open)) this.open = null;
    this.preview = null;
    this.sync();
    this.renderTop();
    this.renderLeft();
    this.renderTags();
    this.renderBottom();
    this.updateRight();
    this.showBuild();
    this.host.focus(this.open);
    this.layoutDirty = true;
  }

  /** Esc: step back out of whatever is open. Returns false when there is nothing to step out of, and the screen should close. */
  escape(): boolean {
    if (document.activeElement === this.nameInput) {
      this.nameInput.value = this.host.workshop.current(this.id).name;
      this.nameInput.blur();
      return true;
    }
    if (this.menu) {
      this.setMenu(null);
      return true;
    }
    if (this.sheetOpen) {
      this.toggleSheet();
      return true;
    }
    if (this.open) {
      this.closeSlot();
      return true;
    }
    return false;
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
  }

  // ------------------------------------------------------------------ state changes

  /** The build as saved, and its figures. */
  private sync(): void {
    this.cur = this.host.workshop.build(this.id);
    this.curBench = bench(this.cur);
  }

  /** The build that should be on the bench now: the previewed one, or the saved one. */
  private shown(): Build {
    return this.preview ? this.host.workshop.preview(this.id, this.preview.slot, this.preview.part) : this.cur;
  }

  private showBuild(): void {
    const b = this.shown();
    const key = `${b.airframe}|${b.code}|${b.finish}`;
    if (key !== this.shownKey) {
      this.shownKey = key;
      this.host.show(b);
    }
    this.updateFigures();
  }

  private selectAirframe(id: AirframeId): void {
    const w = this.host.workshop;
    if (!w.airframeUnlocked(id)) {
      this.lockedNote = id;
      this.host.sound('locked');
      this.renderTop();
      const tab = this.top.querySelector(`[data-airframe="${id}"]`);
      if (tab) flash(tab, 'ws-shake');
      this.focusIn(this.top, `[data-airframe="${id}"]`);
      return;
    }
    if (id === this.id) {
      if (this.lockedNote) {
        this.lockedNote = null;
        this.renderTop();
      }
      return;
    }
    w.setAirframe(id);
    this.lockedNote = null;
    this.open = null;
    this.menu = null;
    this.host.sound('open');
    this.refresh();
    this.focusIn(this.top, `[data-airframe="${id}"]`);
  }

  private openSlot(slot: SlotId): void {
    if (slotIsFixed(this.id, slot)) return;
    if (this.open === slot) {
      this.closeSlot();
      return;
    }
    const w = this.host.workshop;
    // Which parts are new is read before the slot is marked as looked at, so this visit can still say so.
    const fresh = new Set(AIRFRAMES[this.id].pool[slot].map(([pid]) => pid).filter((pid) => w.isFresh(this.id, pid)));
    w.markSeen(this.id, slot);
    this.open = slot;
    this.preview = null;
    this.lockedNote = null;
    this.setMenu(null, false);
    this.host.sound('open');
    this.host.focus(slot);
    this.renderTop();
    this.renderLeft(fresh);
    this.renderTags();
    this.showBuild();
    this.layoutDirty = true;
    this.focusIn(this.left, '.ws-card.fitted');
  }

  private closeSlot(): void {
    const slot = this.open;
    if (!slot) return;
    this.open = null;
    this.preview = null;
    this.host.sound('back');
    this.host.focus(null);
    this.renderLeft();
    this.renderTags();
    this.showBuild();
    this.layoutDirty = true;
    this.focusIn(this.left, `[data-slot="${slot}"]`);
  }

  private setPreview(slot: SlotId, part: string): void {
    if (this.cur.parts[slot] === part) {
      this.clearPreview();
      return;
    }
    if (this.preview && this.preview.slot === slot && this.preview.part === part) return;
    this.preview = { slot, part };
    const now = performance.now();
    if (now - this.lastTick > 110) {
      this.lastTick = now;
      this.host.sound('tick');
    }
    this.showBuild();
  }

  private clearPreview(part?: string): void {
    if (!this.preview || (part !== undefined && this.preview.part !== part)) return;
    this.preview = null;
    this.showBuild();
  }

  private fit(slot: SlotId, part: string, card: HTMLElement): void {
    const w = this.host.workshop;
    if (this.cur.parts[slot] === part) return;
    const refuse = (): void => {
      this.host.sound('locked');
      flash(card, 'ws-shake');
    };
    if (!w.partUnlocked(this.id, slot, part) || !w.preview(this.id, slot, part).flyable || !w.equip(this.id, slot, part)) {
      refuse();
      return;
    }
    this.preview = null;
    this.sync();
    this.host.sound('equip');
    this.renderLeft();
    this.renderTags();
    this.showBuild();
    this.host.pulse(slot);
    this.layoutDirty = true;
    const fitted = this.left.querySelector<HTMLElement>(`.ws-card[data-part="${part}"]`);
    if (fitted) {
      flash(fitted, 'ws-fit');
      fitted.focus({ preventScroll: true });
    }
  }

  private toggleSheet(): void {
    this.sheetOpen = !this.sheetOpen;
    this.right.classList.toggle('sheet-open', this.sheetOpen);
    this.sheetToggle.setAttribute('aria-expanded', String(this.sheetOpen));
    this.sheetToggle.querySelector('span')!.textContent = this.sheetOpen ? 'Back to the bars' : 'Spec sheet';
    this.host.sound(this.sheetOpen ? 'open' : 'back');
    this.updateFigures();
  }

  private setMenu(menu: Menu, sound = true): void {
    if (this.menu === menu) return;
    this.menu = menu;
    if (menu === 'finish') this.host.workshop.markSeen(this.id);
    if (sound) this.host.sound(menu ? 'open' : 'back');
    this.renderBottom();
    if (menu) this.focusIn(this.bottom, '.ws-pop button');
  }

  private focusIn(scope: Element, selector: string): void {
    scope.querySelector<HTMLElement>(selector)?.focus({ preventScroll: false });
  }

  // ------------------------------------------------------------------ top bar

  private renderTop(): void {
    const w = this.host.workshop;
    const tabs = h('nav', { class: 'ws-tabs', 'aria-label': 'Airframes' });
    for (const id of AIRFRAME_ORDER) {
      const af = AIRFRAMES[id];
      const openTo = w.airframeUnlocked(id);
      const fresh = openTo ? w.freshCount(id) : 0;
      tabs.append(
        h(
          'button',
          {
            class: `ws-tab${id === this.id ? ' on' : ''}${openTo ? '' : ' locked'}`,
            type: 'button',
            'data-airframe': id,
            'aria-pressed': String(id === this.id),
            title: openTo ? af.tagline : `Locked. ${w.airframeRequirement(id)}.`,
            onclick: () => this.selectAirframe(id),
          },
          h('span', { class: 'ws-tab-name' }, af.name),
          openTo ? h('span', { class: 'ws-tab-sub' }, `Level ${w.level(id)}`, fresh > 0 ? h('i', { class: 'ws-dot', title: `${fresh} new` }) : null) : h('span', { class: 'ws-tab-sub' }, lockIcon(), 'Locked'),
        ),
      );
    }

    const p = w.progress(this.id);
    const top = p.level >= p.max;
    const level = h(
      'div',
      { class: 'ws-level', title: top ? `${AIRFRAMES[this.id].name} is at its top level.` : `Flying the ${AIRFRAMES[this.id].name} earns it experience. Each level opens parts for it.` },
      h('span', { class: 'ws-level-badge num' }, String(p.level)),
      h(
        'div',
        { class: 'ws-level-body' },
        h('div', { class: 'ws-level-text' }, h('b', null, `Level ${p.level} of ${p.max}`), h('span', { class: 'num' }, top ? 'Top level' : `${p.span - p.into} to level ${p.level + 1}`)),
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(p.fraction * 100)) }, h('i', { style: `width:${(p.fraction * 100).toFixed(1)}%` })),
      ),
    );

    this.top.replaceChildren(
      button('Back', () => this.host.back(), { compact: true, quiet: true, small: 'Esc', cls: 'ws-back' }),
      h('div', { class: 'ws-title' }, h('span', { class: 'label' }, 'Field shop'), h('h2', null, 'Workshop')),
      tabs,
      level,
    );

    if (this.lockedNote) {
      const af = AIRFRAMES[this.lockedNote];
      this.caption.className = 'ws-caption locked';
      this.caption.replaceChildren(h('b', null, `${af.name} is locked. `), `${w.airframeRequirement(this.lockedNote)} to open it. ${af.tagline}`);
    } else {
      this.caption.className = 'ws-caption';
      this.caption.replaceChildren(h('b', null, `${AIRFRAMES[this.id].name}. `), AIRFRAMES[this.id].tagline);
    }
  }

  // ------------------------------------------------------------------ left dock

  private problems(): HTMLElement | null {
    if (this.cur.problems.length === 0) return null;
    return h(
      'div',
      { class: 'ws-problems' },
      ...this.cur.problems.map((p) => h('p', { class: `ws-problem ${p.level}` }, h('b', null, p.level === 'error' ? 'Cannot fly. ' : 'Mind this. '), p.text)),
    );
  }

  private renderLeft(fresh?: Set<string>): void {
    const list = this.left.querySelector('.ws-scroll');
    const scroll = list ? list.scrollTop : 0;
    if (this.open) this.renderSlot(this.open, fresh ?? new Set());
    else this.renderOverview();
    const after = this.left.querySelector('.ws-scroll');
    if (after && list && this.open) after.scrollTop = scroll;
  }

  private renderOverview(): void {
    const w = this.host.workshop;
    const rows = h('div', { class: 'ws-scroll ws-slots' });
    for (const slot of SLOT_ORDER) {
      const part = PARTS[this.cur.parts[slot]]!;
      const fixed = slotIsFixed(this.id, slot);
      const fresh = fixed ? 0 : w.freshCount(this.id, slot);
      const inner: Child[] = [
        h('span', { class: 'label' }, SLOTS[slot].name),
        h('span', { class: 'ws-slot-part' }, part.name),
        fixed ? h('span', { class: 'ws-slot-note' }, 'Fixed') : fresh > 0 ? h('span', { class: 'ws-slot-note new' }, `${fresh} new`) : h('i', { class: 'ws-chev', 'aria-hidden': 'true' }),
      ];
      rows.append(
        fixed
          ? h('div', { class: 'ws-slot fixed', title: `${SLOTS[slot].name}: only one part fits this airframe.` }, ...inner)
          : h('button', { class: 'ws-slot', type: 'button', 'data-slot': slot, title: SLOTS[slot].blurb, onclick: () => this.openSlot(slot) }, ...inner),
      );
    }
    put(
      this.left,
      h('header', { class: 'ws-dock-head' }, h('span', { class: 'label' }, 'The build'), h('h3', null, 'Nine slots'), h('p', { class: 'ws-blurb' }, 'Choose a slot to see what fits it and what each part would change.')),
      this.problems(),
      rows,
    );
  }

  private renderSlot(slot: SlotId, fresh: Set<string>): void {
    const w = this.host.workshop;
    const pool = [...AIRFRAMES[this.id].pool[slot]].sort((a, b) => a[1] - b[1]);
    const cards = h('div', { class: 'ws-scroll ws-cards' });
    for (const [pid, level] of pool) {
      const part = PARTS[pid]!;
      const fitted = this.cur.parts[slot] === pid;
      const unlocked = w.partUnlocked(this.id, slot, pid);
      const pv = fitted ? null : w.preview(this.id, slot, pid);
      const deltas = pv ? compare(this.curBench.sheet, bench(pv).sheet) : [];
      const perks = partPerks(part);
      const grounded = pv !== null && !pv.flyable;

      const gains: Child[] = [];
      const costs: Child[] = [];
      // Colour and the little triangle say which is which on screen; the hidden word says it to a screen reader.
      const gain = (): HTMLElement => h('span', { class: 'ws-sr' }, 'Gain: ');
      const cost = (): HTMLElement => h('span', { class: 'ws-sr' }, 'Cost: ');
      for (const p of perks) (p.good ? gains : costs).push(h('span', { class: `ws-d ${p.good ? 'up' : 'down'}` }, p.good ? gain() : cost(), p.text));
      for (const d of deltas.filter((x) => x.better).slice(0, 3)) gains.push(h('span', { class: 'ws-d up' }, gain(), `${d.label} `, h('span', { class: 'num' }, d.text)));
      for (const d of deltas.filter((x) => !x.better).slice(0, 3)) costs.push(h('span', { class: 'ws-d down' }, cost(), `${d.label} `, h('span', { class: 'num' }, d.text)));

      let state: HTMLElement;
      if (fitted) state = h('span', { class: 'ws-state fitted' }, 'Fitted');
      else if (!unlocked) state = h('span', { class: 'ws-state locked' }, lockIcon(), `Level ${level}`);
      else if (grounded) state = h('span', { class: 'ws-state bad' }, 'Cannot fly');
      else state = h('span', { class: 'ws-state' }, fresh.has(pid) ? h('b', { class: 'ws-new' }, 'New') : 'Fit');

      // A warning this part would bring that the build does not have now.
      const warn = pv && !grounded && pv.problems.length > this.cur.problems.length ? pv.problems.find((p) => !this.cur.problems.some((q) => q.text === p.text)) : undefined;
      const reason = grounded ? pv.problems.find((p) => p.level === 'error') : undefined;

      const card = h(
        'button',
        {
          class: `ws-card${fitted ? ' fitted' : ''}${unlocked ? '' : ' locked'}${grounded ? ' grounded' : ''}`,
          type: 'button',
          'data-part': pid,
          'aria-pressed': String(fitted),
          'aria-disabled': unlocked && !grounded ? undefined : 'true',
          title: fitted ? 'Fitted now.' : !unlocked ? `Opens when the ${AIRFRAMES[this.id].name} reaches level ${level}.` : grounded ? 'This part would ground the build.' : 'Fit this part.',
        },
        h('span', { class: 'ws-card-head' }, h('b', { class: 'ws-card-name' }, part.name), state),
        h('span', { class: 'ws-card-note' }, part.note),
        gains.length + costs.length > 0
          ? h(
              'span',
              { class: 'ws-deltas' },
              h('span', { class: 'ws-col' }, ...gains),
              h('span', { class: 'ws-col' }, ...costs),
            )
          : fitted
            ? h('span', { class: 'ws-card-foot' }, 'The figures on the right are with this part.')
            : h('span', { class: 'ws-card-foot' }, 'Changes nothing you would notice.'),
        reason ? h('span', { class: 'ws-card-warn bad' }, reason.text) : warn ? h('span', { class: 'ws-card-warn' }, warn.text) : null,
      );
      card.addEventListener('pointerenter', () => this.setPreview(slot, pid));
      card.addEventListener('pointerleave', () => this.clearPreview(pid));
      card.addEventListener('focus', () => this.setPreview(slot, pid));
      card.addEventListener('blur', () => this.clearPreview(pid));
      card.addEventListener('click', () => this.fit(slot, pid, card));
      cards.append(card);
    }

    const head = h(
      'header',
      { class: 'ws-dock-head' },
      button('All slots', () => this.closeSlot(), { compact: true, quiet: true, small: 'Esc', cls: 'ws-up' }),
      h('h3', null, SLOTS[slot].name),
      h('p', { class: 'ws-blurb' }, SLOTS[slot].blurb),
    );
    put(this.left, head, this.problems(), cards);
  }

  // ------------------------------------------------------------------ callout tags

  private renderTags(): void {
    const w = this.host.workshop;
    const make = (slot: SlotId): HTMLElement => {
      const part = PARTS[this.cur.parts[slot]]!;
      const fixed = slotIsFixed(this.id, slot);
      const fresh = fixed ? 0 : w.freshCount(this.id, slot);
      const inner: Child[] = [h('span', { class: 'label' }, SLOTS[slot].name, fresh > 0 ? h('i', { class: 'ws-dot', title: `${fresh} new` }) : null), h('span', { class: 'ws-tag-part' }, part.name)];
      const title = `${SLOTS[slot].name}: ${part.name}`;
      return fixed
        ? h('div', { class: 'ws-tag fixed', title: `${title}. Only one part fits this airframe.` }, ...inner)
        : h('button', { class: `ws-tag${this.open === slot ? ' on' : ''}`, type: 'button', 'aria-pressed': String(this.open === slot), title, onclick: () => this.openSlot(slot) }, ...inner);
    };
    const fill = (col: HTMLElement, slots: SlotId[]): void => {
      const tags = slots.map(make);
      col.replaceChildren(...tags);
      slots.forEach((slot, i) => {
        const line = this.lines.find((l) => l.slot === slot)!;
        line.tag = tags[i]!;
        line.last = '';
        line.path.classList.toggle('on', this.open === slot);
        line.path.classList.toggle('fixed', slotIsFixed(this.id, slot));
        line.dot.classList.toggle('on', this.open === slot);
        line.dot.classList.toggle('fixed', slotIsFixed(this.id, slot));
      });
    };
    fill(this.tagsLeft, TAGS_LEFT);
    fill(this.tagsRight, TAGS_RIGHT);
    this.stage.classList.toggle('slot-open', this.open !== null);
  }

  /** Where each tag's line starts, in the stage's own pixels. Read once after a change of layout, not every frame. */
  private measure(): void {
    const s = this.stage.getBoundingClientRect();
    if (s.width === 0) return;
    this.layoutDirty = false;
    this.stageLeft = s.left;
    this.stageTop = s.top;
    this.linesSvg.setAttribute('viewBox', `0 0 ${s.width} ${s.height}`);
    this.linesSvg.setAttribute('width', String(s.width));
    this.linesSvg.setAttribute('height', String(s.height));
    for (const line of this.lines) {
      if (!line.tag) continue;
      const r = line.tag.getBoundingClientRect();
      line.sx = Math.round((line.side === 'left' ? r.right : r.left) - s.left);
      line.sy = Math.round(r.top + r.height / 2 - s.top);
      line.last = '';
    }
  }

  // ------------------------------------------------------------------ right dock

  private buildRight(): void {
    for (const k of BAR_ORDER) {
      const row: BarRow = {
        fill: h('i', { class: 'ws-fill' }),
        gain: h('i', { class: 'ws-gain' }),
        loss: h('i', { class: 'ws-loss' }),
        num: h('span', { class: 'ws-bar-num num' }),
        delta: h('span', { class: 'ws-bar-delta num' }),
      };
      this.bars[k] = row;
      this.meters.append(h('div', { class: 'ws-bar', title: BAR_HINTS[k] }, h('span', { class: 'label' }, BAR_NAMES[k]), h('span', { class: 'ws-track' }, row.fill, row.gain, row.loss), row.num, row.delta));
    }
    const figures = h('div', { class: 'ws-figures' });
    for (const f of FIGURES) {
      const row: FigureRow = { value: h('span', { class: 'ws-fig-value num' }), delta: h('span', { class: 'ws-fig-delta num' }) };
      this.figures.push(row);
      figures.append(h('div', { class: 'ws-fig', title: f.hint }, h('span', { class: 'ws-fig-label' }, f.label), row.value, row.delta));
    }
    this.sheetToggle.setAttribute('aria-expanded', 'false');
    this.nameInput.addEventListener('change', () => this.rename());
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.nameInput.blur();
      e.stopPropagation();
    });
    this.right.append(
      h('header', { class: 'ws-dock-head' }, this.frameName, this.nameInput),
      h('div', { class: 'ws-char', 'aria-live': 'polite' }, this.characterWord, this.characterLine),
      h('div', { class: 'ws-bars-view' }, this.meters, figures),
      h('div', { class: 'ws-sheet-view' }, h('p', { class: 'ws-blurb' }, 'Every figure is worked out from the parts, the same way the flight itself is.'), this.sheet),
      this.sheetToggle,
    );
  }

  private rename(): void {
    const w = this.host.workshop;
    w.rename(this.id, w.activeIndex(this.id), this.nameInput.value);
    this.nameInput.value = w.current(this.id).name;
    this.renderBottom();
  }

  /** The parts of the right dock that only change with the airframe or the saved build. */
  private updateRight(): void {
    const w = this.host.workshop;
    this.frameName.textContent = `${AIRFRAMES[this.id].name} · build ${w.activeIndex(this.id) + 1} of ${w.builds(this.id).length}`;
    if (document.activeElement !== this.nameInput) this.nameInput.value = w.current(this.id).name;
  }

  /** The bars, the figures and the sheet for what is on the bench, against what is saved. */
  private updateFigures(): void {
    const base = this.curBench;
    const previewing = this.preview !== null;
    const now = previewing ? bench(this.shown()) : base;

    this.characterWord.textContent = now.character;
    this.characterWord.className = `ws-char-word c-${now.character.toLowerCase().replace(' ', '-')}`;
    this.characterLine.textContent = previewing && now.character !== base.character ? `With this part (it is ${base.character.toLowerCase()} now). ${CHARACTER_LINES[now.character]}` : CHARACTER_LINES[now.character];

    for (const k of BAR_ORDER) {
      const row = this.bars[k];
      const before = base.bars[k];
      const after = now.bars[k];
      row.fill.style.width = `${Math.min(before, after).toFixed(1)}%`;
      row.gain.style.left = `${before.toFixed(1)}%`;
      row.gain.style.width = `${Math.max(0, after - before).toFixed(1)}%`;
      row.loss.style.left = `${after.toFixed(1)}%`;
      row.loss.style.width = `${Math.max(0, before - after).toFixed(1)}%`;
      row.num.textContent = String(Math.round(after));
      const d = Math.round(after) - Math.round(before);
      row.delta.textContent = d === 0 ? '' : signed(d, 0);
      row.delta.className = `ws-bar-delta num${d > 0 ? ' up' : d < 0 ? ' down' : ''}`;
    }

    FIGURES.forEach((f, i) => {
      const row = this.figures[i]!;
      const before = base.sheet[f.key];
      const after = now.sheet[f.key];
      row.value.textContent = f.format(after);
      const digits = f.digits(before);
      const d = Number(after.toFixed(digits)) - Number(before.toFixed(digits));
      if (!previewing || Math.abs(d) < 0.5 * Math.pow(10, -digits)) {
        row.delta.textContent = '';
        row.delta.className = 'ws-fig-delta num';
      } else {
        row.delta.textContent = `${signed(d, digits)}${f.unit}`;
        row.delta.className = `ws-fig-delta num ${d * f.sense > 0 ? 'up' : 'down'}`;
      }
    });

    if (this.sheetOpen) {
      const was = sheetRows(base.sheet);
      const rows = sheetRows(now.sheet);
      this.sheet.replaceChildren(
        ...rows.flatMap((r, i) => {
          const changed = previewing && was[i]!.value !== r.value;
          return [h('dt', { title: r.hint }, r.label), h('dd', { class: `num${changed ? ' changed' : ''}`, title: changed ? `Now ${was[i]!.value}` : r.hint }, r.value)];
        }),
      );
    }
  }

  // ------------------------------------------------------------------ bottom bar

  private renderBottom(): void {
    const w = this.host.workshop;
    const builds = h('div', { class: 'ws-builds', role: 'group', 'aria-label': 'Saved builds' });
    w.builds(this.id).forEach((b, i) => {
      const on = i === w.activeIndex(this.id);
      builds.append(
        h(
          'button',
          {
            class: `ws-build${on ? ' on' : ''}`,
            type: 'button',
            'aria-pressed': String(on),
            title: on ? `${b.name}: the build on the bench. Rename it at the top right.` : `Switch to ${b.name}.`,
            onclick: () => {
              if (on) return;
              w.selectBuild(this.id, i);
              this.host.sound('open');
              this.menu = null;
              this.refresh();
              this.focusIn(this.bottom, '.ws-build.on');
            },
          },
          h('i', { class: 'ix', 'aria-hidden': 'true' }, String(i + 1)),
          h('span', { class: 'ws-build-name' }, b.name),
        ),
      );
    });

    // ----- blueprints
    const bpWrap = h('div', { class: 'ws-menu' });
    const bpButton = button('Blueprints', () => this.setMenu(this.menu === 'blueprints' ? null : 'blueprints'), { compact: true, cls: 'ws-menu-btn', title: 'Ready-made builds.' });
    bpButton.setAttribute('aria-expanded', String(this.menu === 'blueprints'));
    bpWrap.append(bpButton);
    if (this.menu === 'blueprints') {
      const pop = h('div', { class: 'ws-pop', role: 'menu', 'aria-label': 'Blueprints' }, h('p', { class: 'ws-pop-head' }, h('b', null, 'Blueprints. '), 'Ready-made builds. Choosing one replaces the parts of the build on the bench.'));
      for (const bp of w.blueprints(this.id)) {
        const missing = w.blueprintMissing(this.id, bp);
        const item = h(
          'button',
          { class: `ws-pop-item${missing ? ' locked' : ''}`, type: 'button', role: 'menuitem', 'aria-disabled': missing ? 'true' : undefined },
          h('span', { class: 'ws-pop-top' }, h('b', null, bp.name), missing ? h('span', { class: 'ws-state locked' }, lockIcon(), `Level ${missing.level}`) : h('span', { class: 'ws-state' }, 'Fit')),
          h('span', { class: 'ws-pop-note' }, bp.note),
          missing ? h('span', { class: 'ws-pop-wait' }, `Waits for ${SLOTS[missing.slot].name.toLowerCase()}: ${PARTS[missing.part]!.name} (level ${missing.level}).`) : null,
        );
        item.addEventListener('click', () => {
          if (missing || !w.applyBlueprint(this.id, bp.id)) {
            this.host.sound('locked');
            flash(item, 'ws-shake');
            return;
          }
          this.menu = null;
          this.host.sound('equip');
          this.refresh();
          this.focusIn(this.bottom, '.ws-menu-btn');
        });
        pop.append(item);
      }
      bpWrap.append(pop);
    }

    // ----- finishes
    const finish = FINISHES.find((f) => f.id === w.current(this.id).finish) ?? FINISHES[0]!;
    const freshFinish = FINISHES.some((f) => w.isFresh(this.id, `finish:${f.id}`));
    const finWrap = h('div', { class: 'ws-menu' });
    const finButton = h(
      'button',
      { class: 'btn sm ws-menu-btn ws-finish-btn', type: 'button', 'aria-expanded': String(this.menu === 'finish'), title: `Finish: ${finish.name}. The colour of the props and accents.`, onclick: () => this.setMenu(this.menu === 'finish' ? null : 'finish') },
      h('i', { class: 'ws-swatch', style: `background:${hex(finish.accent)}`, 'aria-hidden': 'true' }),
      h('span', null, 'Finish'),
      freshFinish ? h('i', { class: 'ws-dot', title: 'New finish' }) : null,
    );
    finWrap.append(finButton);
    if (this.menu === 'finish') {
      const pop = h('div', { class: 'ws-pop ws-pop-finish', role: 'menu', 'aria-label': 'Finishes' }, h('p', { class: 'ws-pop-head' }, h('b', null, 'Finish. '), 'The colour of the props and accents. It changes nothing else.'));
      for (const f of FINISHES) {
        const unlocked = w.finishUnlocked(this.id, f.id);
        const on = f.id === finish.id;
        const item = h(
          'button',
          { class: `ws-pop-item ws-finish${on ? ' on' : ''}${unlocked ? '' : ' locked'}`, type: 'button', role: 'menuitem', 'aria-disabled': unlocked ? undefined : 'true' },
          h('i', { class: 'ws-swatch', style: `background:${hex(f.accent)}`, 'aria-hidden': 'true' }),
          h('b', null, f.name),
          on ? h('span', { class: 'ws-state fitted' }, 'On') : unlocked ? h('span', { class: 'ws-state' }, 'Use') : h('span', { class: 'ws-state locked' }, lockIcon(), `Level ${f.level}`),
        );
        item.addEventListener('click', () => {
          if (!w.setFinish(this.id, f.id)) {
            this.host.sound('locked');
            flash(item, 'ws-shake');
            return;
          }
          this.sync();
          this.host.sound('equip');
          this.showBuild();
          this.renderBottom();
          this.focusIn(this.bottom, '.ws-finish.on');
        });
        pop.append(item);
      }
      finWrap.append(pop);
    }

    const stock = button(
      'Back to stock',
      () => {
        w.resetBuild(this.id);
        this.menu = null;
        this.host.sound('back');
        this.refresh();
        this.focusIn(this.bottom, '.ws-stock');
      },
      { compact: true, quiet: true, cls: 'ws-stock', title: 'Put the parts this airframe came with back on the build on the bench.' },
    );
    if (this.cur.stock) stock.disabled = true;

    const fly = button('Test flight', () => this.host.testFlight(), { primary: true, cls: 'ws-fly', small: this.cur.flyable ? 'free flight' : undefined, title: 'Fly this build in free flight.' });
    if (!this.cur.flyable) fly.disabled = true;

    this.bottom.replaceChildren(builds, h('div', { class: 'ws-tools' }, bpWrap, finWrap, stock), fly);
  }

  // ------------------------------------------------------------------ pointer and keys

  private listen(): void {
    const stage = this.stage;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as Element).closest('button')) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('dragging');
    });
    stage.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (dx === 0 && dy === 0) return;
      d.x = e.clientX;
      d.y = e.clientY;
      this.host.orbit(dx, dy);
    });
    const release = (e: PointerEvent): void => {
      if (!this.drag || this.drag.id !== e.pointerId) return;
      this.drag = null;
      stage.classList.remove('dragging');
      if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    };
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    stage.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.deltaY !== 0) this.host.zoom(Math.max(-3, Math.min(3, e.deltaY / 100)));
      },
      { passive: false },
    );
    stage.addEventListener('keydown', (e) => {
      if (e.target !== stage) return;
      const step = 28;
      if (e.key === 'ArrowLeft') this.host.orbit(-step, 0);
      else if (e.key === 'ArrowRight') this.host.orbit(step, 0);
      else if (e.key === 'ArrowUp') this.host.orbit(0, -step);
      else if (e.key === 'ArrowDown') this.host.orbit(0, step);
      else if (e.key === '+' || e.key === '=') this.host.zoom(-1);
      else if (e.key === '-' || e.key === '_') this.host.zoom(1);
      else return;
      e.preventDefault();
    });
    // A click anywhere else closes an open menu.
    this.root.addEventListener('pointerdown', (e) => {
      if (this.menu && !(e.target as Element).closest('.ws-menu')) this.setMenu(null, false);
    });
    window.addEventListener('resize', this.onResize);
  }
}

// ---------------------------------------------------------------------------------- after a flight

/**
 * What a flight earned the airframe, for the screens after a flight. Returns
 * null when there is nothing to show. Self-contained: it does not need the
 * workshop screen around it.
 */
export function xpPanel(award: XpAward | null): HTMLElement | null {
  if (!award || (award.gained <= 0 && award.unlocked.length === 0)) return null;
  const up = award.levelAfter > award.levelBefore;
  const top = award.toNext <= 0;
  const percent = Math.max(0, Math.min(100, award.progress * 100));
  const shown = award.unlocked.slice(0, 6);
  const more = award.unlocked.length - shown.length;
  const line = (u: XpAward['unlocked'][number]): HTMLElement =>
    u.kind === 'part'
      ? h('li', null, h('span', { class: 'xp-where' }, u.where), h('b', null, u.name))
      : u.kind === 'airframe'
        ? h('li', { class: 'xp-airframe' }, h('span', { class: 'xp-where' }, 'New airframe'), h('b', null, u.name))
        : h('li', null, h('span', { class: 'xp-where' }, 'Finish'), h('b', null, u.name.replace(/ finish$/, '')));
  return h(
    'section',
    { class: `xp-panel${up ? ' xp-up' : ''}`, 'aria-label': 'Workshop experience' },
    h(
      'div',
      { class: 'xp-head' },
      h('span', { class: 'xp-gain' }, `+${award.gained} XP`),
      h('span', { class: 'xp-frame' }, award.airframeName),
      up ? h('span', { class: 'xp-flag' }, 'Level up') : null,
    ),
    h(
      'div',
      { class: 'xp-row' },
      h('span', { class: 'xp-badge' }, String(award.levelAfter)),
      h(
        'div',
        { class: 'xp-body' },
        h('div', { class: 'xp-text' }, h('b', null, up ? `Level ${award.levelBefore} to level ${award.levelAfter}` : `Level ${award.levelAfter}`), h('span', null, top ? 'Top level' : `${award.toNext} to level ${award.levelAfter + 1}`)),
        h('div', { class: 'xp-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(percent)) }, h('i', { style: `--to:${percent.toFixed(1)}%` })),
      ),
    ),
    shown.length > 0
      ? h('div', { class: 'xp-opened' }, h('span', { class: 'xp-label' }, award.unlocked.length === 1 ? 'Opened in the workshop' : `Opened in the workshop · ${award.unlocked.length}`), h('ul', null, ...shown.map(line), more > 0 ? h('li', { class: 'xp-more' }, `and ${more} more`) : null))
      : null,
  );
}
