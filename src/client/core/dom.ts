// Tiny DOM helpers. Nothing here builds HTML from strings: elements are made
// with createElement and text goes in with textContent, so a player's name can
// never be read as markup.

export type Child = Node | string | number | null | undefined | false;

type Handlers = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
type AttrValue = string | number | boolean | null | undefined;

export interface Props {
  class?: string;
  id?: string;
  text?: string;
  attrs?: Record<string, AttrValue>;
  data?: Record<string, AttrValue>;
  on?: Handlers;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function setAttr(el: Element, name: string, value: AttrValue): void {
  if (value === null || value === undefined || value === false) el.removeAttribute(name);
  else el.setAttribute(name, value === true ? '' : String(value));
}

export function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.id) el.id = props.id;
  if (props.text !== undefined) el.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) setAttr(el, name, value);
  for (const [name, value] of Object.entries(props.data ?? {})) {
    if (value === null || value === undefined || value === false) delete el.dataset[name];
    else el.dataset[name] = value === true ? '' : String(value);
  }
  for (const [event, handler] of Object.entries(props.on ?? {})) el.addEventListener(event, handler as EventListener);
  append(el, children);
  return el;
}

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, AttrValue> = {},
  ...children: (SVGElement | null | undefined | false)[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) setAttr(el, name, value);
  append(el, children);
  return el;
}

export function clear(el: Element): void {
  el.replaceChildren();
}

export function setAttrs(el: Element, attrs: Record<string, AttrValue>): void {
  for (const [name, value] of Object.entries(attrs)) setAttr(el, name, value);
}

/** Restarts a CSS animation on an element by toggling a class (it is skipped by the reduced-motion rules). */
export function replayClass(el: Element, className: string): void {
  el.classList.remove(className);
  void (el as HTMLElement).offsetWidth; // force a style flush so re-adding the class restarts the animation
  el.classList.add(className);
}

// --- screen-reader announcements ---------------------------------------------

/**
 * Speaks a message through a visually hidden live region. The region is
 * cleared first so the same sentence is read again when it repeats.
 */
export function announce(message: string, politeness: 'polite' | 'assertive' = 'polite'): void {
  const region = document.getElementById(politeness === 'polite' ? 'live-polite' : 'live-assertive');
  if (!region) return;
  region.textContent = '';
  window.setTimeout(() => {
    region.textContent = message;
  }, 40);
}

// --- focus ---------------------------------------------------------------------

/** Moves focus to an element that is not normally focusable (a heading, the main area) without a visible ring. */
export function focusProgrammatically(el: HTMLElement | null): void {
  if (!el) return;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: false });
}

/**
 * A button that has just switched itself off (the last page, the first page) cannot keep the focus, and the
 * focus would fall to the page itself. Passing it to the button that still works keeps a keyboard user in place.
 */
export function passFocusOn(pressed: HTMLButtonElement, other: HTMLButtonElement): void {
  if (pressed.disabled && !other.disabled) other.focus({ preventScroll: true });
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}
