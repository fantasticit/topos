import type { ColorScheme } from './theme.js';

export type SchemePreference = ColorScheme | 'system';

export function systemScheme(): ColorScheme {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function resolveScheme(preference: SchemePreference, system: ColorScheme): ColorScheme {
  return preference === 'system' ? system : preference;
}
