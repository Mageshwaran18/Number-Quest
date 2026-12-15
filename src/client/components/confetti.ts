// A small hand-written confetti burst on a canvas, about 1.5 seconds long. It
// is skipped entirely when the player prefers reduced motion, and the canvas is
// removed as soon as the burst ends.

import { prefersReducedMotion } from '../core/motion.js';

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  spin: number;
  color: string;
  shape: 'rect' | 'circle';
}

const FALLBACK_COLORS = ['#FFB547', '#7C5CFF', '#34D399', '#FF6B6B', '#5EA8FF', '#FFD86B'];

function themeColors(): string[] {
  const style = getComputedStyle(document.documentElement);
  const colors = ['--confetti-1', '--confetti-2', '--confetti-3', '--confetti-4', '--confetti-5', '--confetti-6']
    .map((name) => style.getPropertyValue(name).trim())
    .filter(Boolean);
  return colors.length > 0 ? colors : FALLBACK_COLORS;
}

export const CONFETTI_MS = 1500;

/** Fires one burst from the middle of the screen. Resolves when it has finished (immediately with reduced motion). */
export function burstConfetti(random: () => number = Math.random): Promise<void> {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') return Promise.resolve();

  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.testid = 'confetti';
  document.body.append(canvas);

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return Promise.resolve();
  }
  ctx.scale(dpr, dpr);

  const colors = themeColors();
  const count = width < 520 ? 90 : 140;
  const pieces: Piece[] = Array.from({ length: count }, () => {
    const angle = -Math.PI / 2 + (random() - 0.5) * 1.9; // mostly upwards, fanning out
    const speed = 7 + random() * 9;
    return {
      x: width / 2 + (random() - 0.5) * 80,
      y: height * 0.38,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 6 + random() * 6,
      rotation: random() * Math.PI * 2,
      spin: (random() - 0.5) * 0.4,
      color: colors[Math.floor(random() * colors.length)] ?? '#FFB547',
      shape: random() < 0.3 ? 'circle' : 'rect',
    };
  });

  return new Promise<void>((resolve) => {
    const start = performance.now();
    const frame = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, width, height);
      const fade = elapsed > CONFETTI_MS - 400 ? Math.max(0, (CONFETTI_MS - elapsed) / 400) : 1;
      for (const piece of pieces) {
        piece.vx *= 0.985; // air drag
        piece.vy = piece.vy * 0.985 + 0.38; // gravity
        piece.x += piece.vx;
        piece.y += piece.vy;
        piece.rotation += piece.spin;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(piece.x, piece.y);
        ctx.rotate(piece.rotation);
        ctx.fillStyle = piece.color;
        if (piece.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, piece.size / 2, 0, Math.PI * 2);
          ctx.fill();
        } else ctx.fillRect(-piece.size / 2, -piece.size / 3, piece.size, piece.size * 0.6);
        ctx.restore();
      }
      if (elapsed < CONFETTI_MS && !document.hidden) requestAnimationFrame(frame);
      else {
        canvas.remove();
        resolve();
      }
    };
    requestAnimationFrame(frame);
  });
}
