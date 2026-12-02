export const SURFACE_SMALL_JSON_MAX_BYTES = 4096;
export function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}
export function exactKeys(
  value: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}
export function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
export function smallJsonObjectOf(value: unknown): Readonly<Record<string, unknown>> | null {
  const record = recordOf(value);
  if (record === null) {
    return null;
  }
  try {
    return new TextEncoder().encode(JSON.stringify(record)).length <= SURFACE_SMALL_JSON_MAX_BYTES
      ? record
      : null;
  } catch {
    return null;
  }
}
