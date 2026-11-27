import type { ToposHost } from './host.js';
import { preferenceError } from './preference-documents.js';
import { readRevisionedValue, saveRevisionedValue } from './view-preferences.js';
export type LocalePreference = 'system' | 'zh-CN' | 'en';
function decode(raw: unknown): LocalePreference {
  if (raw !== 'system' && raw !== 'zh-CN' && raw !== 'en') {
    throw preferenceError('INVALID_LOCALE');
  }
  return raw;
}
export function effectiveLocale(requested: LocalePreference, systemLocale: string): 'zh-CN' | 'en' {
  if (requested !== 'system') {
    return requested;
  }
  return systemLocale.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
}
export async function readLocalePreferences(host: ToposHost) {
  const saved = await readRevisionedValue(
    host,
    'locale.json',
    'system' as LocalePreference,
    decode,
  );
  return {
    schemaVersion: 1,
    revision: saved.revision,
    requested: saved.value,
    effectiveLocale: effectiveLocale(saved.value, Intl.DateTimeFormat().resolvedOptions().locale),
  };
}
export async function saveLocalePreferences(host: ToposHost, revision: number, requested: unknown) {
  await saveRevisionedValue(
    host,
    'locale.json',
    revision,
    requested,
    'system' as LocalePreference,
    decode,
  );
  return readLocalePreferences(host);
}
