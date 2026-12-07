/**
 * The workshop screen. PLACEHOLDER: the contract the game is wired to, with
 * just enough on screen to see it working. See specs/workshop-plan.md.
 */

import type { XpAward, Workshop } from '../game/workshop';
import type { UiSound } from '../audio/motors';
import type { Build, SlotId } from '../sim/parts';
import { h } from './dom';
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

export class WorkshopScreen {
  readonly root: HTMLElement;
  private readonly host: WorkshopHost;

  constructor(host: WorkshopHost) {
    this.host = host;
    this.root = h('div', { class: 'screen workshop' });
    this.refresh();
  }

  /** Called every frame while the screen is up: keeps the callouts on their parts. */
  frame(): void {}

  /** Draw again from the store: on entry, and after anything outside the screen changed it. */
  refresh(): void {
    const w = this.host.workshop;
    const build = w.build(w.airframe);
    this.host.show(build);
    this.host.focus(null);
    this.root.replaceChildren(
      h('div', { class: 'ws-placeholder' }, `Workshop: ${build.params.name}`),
      h('button', { class: 'btn', onclick: () => this.host.testFlight() }, 'Test flight'),
      h('button', { class: 'btn', onclick: () => this.host.back() }, 'Back'),
    );
  }

  /** Esc: step back out of an open slot. Returns false when there is nothing to step out of, and the screen should close. */
  escape(): boolean {
    return false;
  }

  dispose(): void {}
}

/** What a flight earned the airframe, for the screens after a flight. Returns null when there is nothing to show. */
export function xpPanel(award: XpAward | null): HTMLElement | null {
  if (!award || award.gained <= 0) return null;
  return h('div', { class: 'xp-panel' }, `+${award.gained} XP · ${award.airframeName} level ${award.levelAfter}`);
}
