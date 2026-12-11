import { it } from 'vitest';

/**
 * Table-driven test helper: one `it` per row, with a title built from the row.
 * Gives typed rows and readable titles for inputs such as undefined and NaN.
 */
/** Readable test-title form of any input, including undefined and NaN. */
export function show(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  return String(value);
}

export function cases<T extends readonly unknown[]>(
  rows: readonly T[],
  title: (...row: T) => string,
  fn: (...row: T) => void | Promise<void>,
): void {
  for (const row of rows) {
    it(title(...row), () => fn(...row));
  }
}
