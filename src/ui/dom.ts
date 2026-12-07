/** Small helpers for building the menus without a framework. */

export type Child = Node | string | number | null | undefined | false;

export interface Attrs {
  class?: string;
  [key: string]: unknown;
}

/**
 * Create an element. `on*` attributes are event listeners, booleans toggle an
 * attribute, everything else is set as an attribute. Text children are always
 * inserted as text, never as markup.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'class') el.className = String(v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  add(el, children);
  return el;
}

/** Create an SVG element, for the few drawings the menus need. Attributes are set as written. */
export function svg(tag: string, attrs?: Record<string, string | number> | null, ...children: Child[]): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  add(el, children);
  return el;
}

export function add(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Set text only when it changed, so per-frame HUD updates do not touch the DOM needlessly. */
export class TextCell {
  private last = '';
  constructor(readonly el: HTMLElement) {}
  set(text: string): void {
    if (text === this.last) return;
    this.last = text;
    this.el.textContent = text;
  }
}

/** 83.4 -> "01:23" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
}

/** 83.42 -> "1:23.4" (lap times) */
export function lapClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const r = seconds - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
}
