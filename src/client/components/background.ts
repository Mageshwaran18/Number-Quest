// The welcome screen's backdrop: soft glowing numbers and bokeh drifting over
// a gradient, on one small canvas. The glowing digits are drawn once into tiny
// sprites, so each frame is just a few dozen image draws. The animation pauses
// when the tab is hidden and is a still picture under "reduce motion".

import { onReducedMotionChange, prefersReducedMotion, watchVisibility } from '../core/motion.js';

interface Drifter {
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  phase: number;
  sprite: number;
}

export interface Background {
  /** Paints the digits and glows again in the colours the page has now, after a change of theme. */
  refresh(): void;
  stop(): void;
}

function cssColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function makeSprite(label: string | null, color: string, glow: string): HTMLCanvasElement {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  if (label === null) {
    // Bokeh: a soft disc with a brighter rim.
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2 - 4);
    gradient.addColorStop(0, glow);
    gradient.addColorStop(0.85, glow);
    gradient.addColorStop(1, 'transparent');
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.fill();
    return canvas;
  }
  ctx.font = '700 48px ui-rounded, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = glow;
  ctx.shadowBlur = 18;
  ctx.fillStyle = color;
  ctx.fillText(label, size / 2, size / 2 + 2);
  ctx.shadowBlur = 0;
  ctx.fillText(label, size / 2, size / 2 + 2);
  return canvas;
}

export function startBackground(host: HTMLElement, random: () => number = Math.random): Background {
  const canvas = document.createElement('canvas');
  canvas.className = 'bg-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { refresh: () => {}, stop: () => canvas.remove() };

  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  let sprites: HTMLCanvasElement[] = [];
  let drifters: Drifter[] = [];
  let frame = 0;
  let last = 0;
  let running = false;
  let stopped = false;

  function buildSprites(): void {
    const glow = cssColor('--bg-glow', '#7C5CFF');
    const digit = cssColor('--bg-digit', '#C9BDFF');
    const labels = ['1', '2', '3', '5', '7', '9', '11', '14', '17', '21', '25', '28', '30'];
    sprites = [...labels.map((label) => makeSprite(label, digit, glow)), makeSprite(null, digit, glow), makeSprite(null, digit, cssColor('--bg-glow-2', '#FFB547'))];
  }

  function populate(): void {
    const density = Math.max(14, Math.min(34, Math.round((width * height) / 52000)));
    drifters = Array.from({ length: density }, (_, index) => ({
      x: random() * width,
      y: random() * height,
      vx: (random() - 0.5) * 7,
      vy: -(4 + random() * 10), // slowly upwards, in pixels per second
      scale: 0.5 + random() * 1.1,
      phase: random() * Math.PI * 2,
      sprite: index % 4 === 0 ? sprites.length - 1 - ((index / 4) % 2) : Math.floor(random() * (sprites.length - 2)),
    }));
  }

  function resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const nextWidth = host.clientWidth || window.innerWidth;
    const nextHeight = host.clientHeight || window.innerHeight;
    // The observer reports once as soon as it starts watching. When the size is the one already painted for, the
    // numbers stay where they are: laying them out again would change a still picture all by itself.
    if (nextWidth === width && nextHeight === height && dpr === pixelRatio) return;
    width = nextWidth;
    height = nextHeight;
    pixelRatio = dpr;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    populate();
    draw(0);
  }

  function draw(seconds: number): void {
    ctx!.clearRect(0, 0, width, height);
    for (const d of drifters) {
      const sprite = sprites[d.sprite];
      if (!sprite) continue;
      const size = 96 * d.scale;
      const pulse = 0.55 + 0.35 * Math.sin(seconds * 0.8 + d.phase);
      ctx!.globalAlpha = pulse * 0.55;
      ctx!.drawImage(sprite, d.x - size / 2, d.y - size / 2, size, size);
    }
    ctx!.globalAlpha = 1;
  }

  function step(now: number): void {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const d of drifters) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      const margin = 60;
      if (d.y < -margin) {
        d.y = height + margin;
        d.x = random() * width;
      }
      if (d.x < -margin) d.x = width + margin;
      if (d.x > width + margin) d.x = -margin;
    }
    draw(now / 1000);
    frame = requestAnimationFrame(step);
  }

  function play(): void {
    if (running || stopped || prefersReducedMotion() || document.hidden) return;
    running = true;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  function pause(): void {
    running = false;
    cancelAnimationFrame(frame);
  }

  /** The sprites are painted once, with the colours of the theme at that moment, so a new theme needs new ones. */
  function refresh(): void {
    buildSprites();
    if (!running) draw(0); // a running animation repaints itself; a still picture has to be painted again
  }

  buildSprites();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  observer?.observe(host);
  resize();
  play();

  const stopVisibility = watchVisibility(play, pause);
  const stopMotion = onReducedMotionChange((reduced) => {
    if (reduced) {
      pause();
      draw(0);
    } else play();
  });

  return {
    refresh,
    stop() {
      stopped = true;
      pause();
      observer?.disconnect();
      stopVisibility();
      stopMotion();
      canvas.remove();
    },
  };
}
