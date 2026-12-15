// Motion helpers. Everything that moves asks `prefersReducedMotion()` first,
// so with "reduce motion" switched on the page shows final values and states
// at once: no count-ups, no confetti, no shaking.

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(REDUCED_MOTION_QUERY).matches
    : false;
}

export function onReducedMotionChange(listener: (reduced: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  const handler = (event: MediaQueryListEvent) => listener(event.matches);
  query.addEventListener('change', handler);
  return () => query.removeEventListener('change', handler);
}

// --- pure maths (unit-tested) ----------------------------------------------

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);

export const easeInOutCubic = (t: number): number => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The value a count-up shows `elapsed` ms into a run of `duration` ms. */
export function countUpValue(from: number, to: number, elapsed: number, duration: number): number {
  if (duration <= 0) return to;
  return Math.round(from + (to - from) * easeOutCubic(elapsed / duration));
}

export const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

// --- DOM helpers ------------------------------------------------------------

export interface CountUpOptions {
  readonly from?: number;
  readonly duration?: number;
  readonly format?: (value: number) => string;
}

/** Counts a number up inside `el`. Returns a function that stops the animation early. */
export function countUp(el: HTMLElement, to: number, options: CountUpOptions = {}): () => void {
  const { from = 0, duration = 900, format = (n: number) => String(n) } = options;
  if (prefersReducedMotion() || from === to || duration <= 0) {
    el.textContent = format(to);
    return () => {};
  }
  const start = performance.now();
  let frame = 0;
  el.textContent = format(from);
  const step = (now: number) => {
    const elapsed = now - start;
    el.textContent = format(countUpValue(from, to, elapsed, duration));
    if (elapsed < duration) frame = requestAnimationFrame(step);
    else el.textContent = format(to);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
    el.textContent = format(to);
  };
}

/** Web Animations helper that does nothing under reduced motion (or where unsupported). */
export function animate(
  el: Element,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  options: KeyframeAnimationOptions,
): Animation | null {
  if (prefersReducedMotion() || typeof el.animate !== 'function') return null;
  return el.animate(keyframes, options);
}

/** Calls `onHidden` when the tab goes to the background and `onVisible` when it comes back. */
export function watchVisibility(onVisible: () => void, onHidden: () => void): () => void {
  const handler = () => (document.hidden ? onHidden() : onVisible());
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}
