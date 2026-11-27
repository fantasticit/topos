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
/** 完整翻译交付前仅启用简体中文；旧请求仍可读取，不把部分翻译当作语言支持。 */
export function effectiveLocale(_requested: LocalePreference, _systemLocale: string): 'zh-CN' {
  return 'zh-CN';
}
export async function readLocalePreferences(host: ToposHost) {
  const saved = await readRevisionedValue(host, 'locale.json', 'zh-CN' as LocalePreference, decode);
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
    'zh-CN' as LocalePreference,
    decode,
  );
  return readLocalePreferences(host);
}
