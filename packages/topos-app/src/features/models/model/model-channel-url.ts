export function normalizedBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}
