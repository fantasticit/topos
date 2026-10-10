export function asStrings(value: unknown): string[] {
  return asRows(value).filter((item): item is string => typeof item === 'string');
}

export function asRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
