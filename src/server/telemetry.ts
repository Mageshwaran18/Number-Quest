// Records accepted and rejected actions. Events carry public views only, so the
// secret appears in telemetry only once a round is over and it is public anyway.
//
// Collectors are best-effort: a failing collector is reported and ignored. It
// must never undo or block a game action that has already been accepted.

import type { GameEvent } from '../shared/models.js';

export interface EventCollector {
  readonly name: string;
  record(event: GameEvent): void | Promise<void>;
}

export type CollectorErrorHandler = (collector: string, error: unknown, event: GameEvent) => void;

export class MemoryCollector implements EventCollector {
  readonly name = 'memory';
  private readonly byRun = new Map<string, GameEvent[]>();

  constructor(private readonly maxEventsPerRun = 200) {}

  record(event: GameEvent): void {
    const list = this.byRun.get(event.runId) ?? [];
    list.push(event);
    if (list.length > this.maxEventsPerRun) list.shift();
    this.byRun.set(event.runId, list);
  }

  list(runId: string): readonly GameEvent[] {
    return [...(this.byRun.get(runId) ?? [])];
  }
}

/** Writes one JSON line per event to stdout. Useful for local inspection. */
export class ConsoleCollector implements EventCollector {
  readonly name = 'console';
  record(event: GameEvent): void {
    console.log(
      JSON.stringify({
        kind: 'game-event',
        runId: event.runId,
        sequence: event.sequence,
        action: event.action,
        input: event.input,
        accepted: event.accepted,
        code: event.code,
        status: event.after.status,
      }),
    );
  }
}

export const defaultErrorHandler: CollectorErrorHandler = (collector, error, event) => {
  // Deliberately logs identifiers only, not the event payload.
  const reason = error instanceof Error ? error.message : String(error);
  console.error(
    `[telemetry] collector "${collector}" failed for run ${event.runId} seq ${event.sequence}: ${reason}`,
  );
};

export class Telemetry {
  constructor(
    private readonly collectors: readonly EventCollector[],
    private readonly onError: CollectorErrorHandler = defaultErrorHandler,
  ) {}

  emit(event: GameEvent): void {
    for (const collector of this.collectors) {
      try {
        const result = collector.record(event);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch((error) => this.safeReport(collector.name, error, event));
        }
      } catch (error) {
        this.safeReport(collector.name, error, event);
      }
    }
  }

  private safeReport(name: string, error: unknown, event: GameEvent): void {
    try {
      this.onError(name, error, event);
    } catch {
      // An error handler failing must not surface into gameplay either.
    }
  }
}

/** Reduces arbitrary request input to a short, safe string for the event log. */
export function sanitiseInput(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') return raw.slice(0, 32);
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return `<${Array.isArray(raw) ? 'array' : typeof raw}>`;
}
