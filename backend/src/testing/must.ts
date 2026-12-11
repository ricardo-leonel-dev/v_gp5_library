// Test helpers for values the compiler sees as possibly undefined (noUncheckedIndexedAccess).
// A missing value fails the test right here, naming what was expected, instead of a later TypeError.

export function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`expected ${what}, got undefined`);
  return value;
}

export function first<T>(rows: readonly T[], what: string): T {
  return must(rows[0], what);
}
