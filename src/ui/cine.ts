/**
 * What goes over the picture during a cut scene: the two black bars, a title
 * card, a line at the foot, and how to skip.
 */

import type { SceneFrame } from '../game/cutscene';
import { h, TextCell } from './dom';

export class CineOverlay {
  readonly el: HTMLElement;
  private readonly over: TextCell;
  private readonly title: TextCell;
  private readonly card: HTMLElement;
  private readonly caption: TextCell;
  private shown = '';
  private said = '';

  constructor(parent: HTMLElement) {
    this.over = new TextCell(h('span', { class: 'cine-over' }));
    this.title = new TextCell(h('h1', { class: 'cine-title' }));
    this.card = h('div', { class: 'cine-card' }, this.over.el, this.title.el);
    this.caption = new TextCell(h('div', { class: 'cine-caption' }));
    this.el = h(
      'div',
      { class: 'cine', 'aria-live': 'polite' },
      h('div', { class: 'cine-bar top' }),
      this.card,
      this.caption.el,
      h('div', { class: 'cine-bar bottom' }, h('span', { class: 'cine-skip' }, h('kbd', null, 'Enter'), ' skip')),
    );
    this.el.hidden = true;
    parent.append(this.el);
  }

  show(on: boolean): void {
    this.el.hidden = !on;
    if (!on) {
      this.shown = '';
      this.said = '';
    }
  }

  set(f: SceneFrame): void {
    const key = f.title ? `${f.title.over}|${f.title.title}` : '';
    if (key !== this.shown) {
      this.shown = key;
      this.card.hidden = !f.title;
      if (f.title) {
        this.over.set(f.title.over);
        this.title.set(f.title.title);
        // Play the rise again for a new card.
        this.card.classList.remove('in');
        void this.card.offsetWidth;
        this.card.classList.add('in');
      }
    }
    const cap = f.caption ?? '';
    if (cap !== this.said) {
      this.said = cap;
      this.caption.set(cap);
      this.caption.el.hidden = cap === '';
    }
  }
}
