// Runs the language-neutral fixture file against the TypeScript rules. The C#
// xUnit tests (dotnet/NumberQuest.Tests) run the very same file, so the two
// implementations are compared case by case.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cases, show } from './cases.js';
import type { Round } from '../../src/shared/models.js';
import { applyGuess, applyHint, computeHint, createRound, parseGuess, toPublicView } from '../../src/shared/rules.js';
import { validateUsername } from '../../src/shared/username.js';

interface Step {
  action: 'guess' | 'hint';
  input: unknown;
  accepted: boolean;
  code?: string;
  status: string;
  attemptsRemaining: number;
  hintsRemaining?: number;
  interval?: [number, number];
  lastFeedback?: string;
  hintText?: string;
  revealedSecret?: number;
  message?: string;
}

interface Fixture {
  config: { min: number; max: number; maxAttempts: number };
  hints: { secret: number; parity: string; primality: string; divisibleBy3: boolean; divisibleBy5: boolean }[];
  rounds: { name: string; secret: number; steps: Step[] }[];
  guessInputs: ({ raw: unknown; ok: true; value: number } | { raw: unknown; ok: false; code: string; message: string })[];
  usernames: ({ raw: unknown; ok: true; username: string; key: string } | { raw: unknown; ok: false; message: string })[];
}

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/shared-cases.json', import.meta.url), 'utf8'),
) as Fixture;

describe('shared fixture: hints', () => {
  it('covers every secret from 1 to 30', () => {
    expect(fixture.hints.map((c) => c.secret)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });

  cases(fixture.hints.map((c) => [c] as const), (c) => `secret ${c.secret}`, (c) => {
    expect(computeHint(c.secret, 'parity')).toMatchObject({ parity: c.parity });
    expect(computeHint(c.secret, 'prime')).toMatchObject({ primality: c.primality });
    expect(computeHint(c.secret, 'divisibility')).toMatchObject({
      divisibleBy3: c.divisibleBy3,
      divisibleBy5: c.divisibleBy5,
    });
  });
});

describe('shared fixture: rounds', () => {
  cases(fixture.rounds.map((r) => [r] as const), (r) => r.name, ({ secret, steps }) => {
    let round: Round = createRound(secret);
    const start = toPublicView(round);
    expect(start.attemptsRemaining).toBe(fixture.config.maxAttempts);
    expect(start.interval).toEqual({ low: fixture.config.min, high: fixture.config.max });

    steps.forEach((step, index) => {
      const label = `step ${index + 1}: ${step.action} ${JSON.stringify(step.input)}`;
      const before = structuredClone(round);
      const decision = step.action === 'guess' ? applyGuess(round, step.input) : applyHint(round, step.input);
      const view = toPublicView(decision.round);

      expect(decision.accepted, label).toBe(step.accepted);
      if (!decision.accepted) {
        expect(decision.code, label).toBe(step.code);
        expect(decision.round, `${label} must leave state unchanged`).toEqual(before);
      }
      if (step.message !== undefined) expect(decision.message, label).toBe(step.message);
      expect(view.status, label).toBe(step.status);
      expect(view.attemptsRemaining, label).toBe(step.attemptsRemaining);
      if (step.hintsRemaining !== undefined) expect(view.hintsRemaining, label).toBe(step.hintsRemaining);
      if (step.interval) expect([view.interval.low, view.interval.high], label).toEqual(step.interval);
      if (step.lastFeedback) expect(view.guesses.at(-1)?.feedback, label).toBe(step.lastFeedback);
      if (step.hintText) expect(view.hints.at(-1)?.text, label).toBe(step.hintText);
      if (step.revealedSecret !== undefined) {
        expect(view.status !== 'playing' && view.secret, label).toBe(step.revealedSecret);
      }
      if (view.status === 'playing') expect(view, label).not.toHaveProperty('secret');

      round = decision.round;
    });
  });
});

describe('shared fixture: guess input', () => {
  cases(fixture.guessInputs.map((c) => [c] as const), (c) => `${show(c.raw)} -> ${c.ok ? c.value : c.code}`, (c) => {
    const result = parseGuess(c.raw);
    expect(result.ok).toBe(c.ok);
    if (c.ok && result.ok) expect(result.value).toBe(c.value);
    if (!c.ok && !result.ok) {
      expect(result.code).toBe(c.code);
      expect(result.message).toBe(c.message);
    }
  });
});

describe('shared fixture: usernames', () => {
  cases(fixture.usernames.map((c) => [c] as const), (c) => show(c.raw), (c) => {
    const result = validateUsername(c.raw);
    expect(result.ok).toBe(c.ok);
    if (c.ok && result.ok) {
      expect(result.username).toBe(c.username);
      expect(result.key).toBe(c.key);
    }
    if (!c.ok && !result.ok) expect(result.message).toBe(c.message);
  });
});
