import type { DocStore } from '@topos/core';

export interface VoiceSettings {
  readonly version: 1;
  readonly revision: number;
  readonly enabled: boolean;
  readonly language: 'auto' | 'zh-CN' | 'en';
  readonly shortcut: 'none';
}
const DEFAULT: VoiceSettings = Object.freeze({
  version: 1,
  revision: 0,
  enabled: false,
  language: 'auto',
  shortcut: 'none',
});
const KEY = 'settings.json';
function decode(raw: unknown): VoiceSettings {
  const value = raw as VoiceSettings;
  if (
    value === null ||
    typeof value !== 'object' ||
    value.version !== 1 ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    typeof value.enabled !== 'boolean' ||
    !['auto', 'zh-CN', 'en'].includes(value.language) ||
    value.shortcut !== 'none'
  ) {
    throw new Error('VOICE_SETTINGS_INVALID');
  }
  return {
    version: 1,
    revision: value.revision,
    enabled: value.enabled,
    language: value.language,
    shortcut: 'none',
  };
}
/** 启用意图与真实模型就绪分开校验；没有绑定时保留键盘路径。 */
export function createVoiceSettings(
  docs: DocStore,
  providerReady: () => Promise<boolean> = async () => false,
) {
  const read = async (): Promise<VoiceSettings> => {
    const raw = await docs.read(KEY);
    return raw === null ? DEFAULT : decode(JSON.parse(raw));
  };
  const save = async (
    expectedRevision: number,
    patch: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<VoiceSettings> => {
    if (
      (patch.enabled === true && !(await providerReady())) ||
      (patch.shortcut !== undefined && patch.shortcut !== 'none')
    ) {
      throw new Error('VOICE_PROVIDER_UNAVAILABLE');
    }
    if (Object.keys(patch).some((key) => !['enabled', 'language', 'shortcut'].includes(key))) {
      throw new Error('VOICE_SETTINGS_INVALID');
    }
    if (docs.runExclusive === undefined) {
      throw new Error('VOICE_LOCK_UNAVAILABLE');
    }
    return docs.runExclusive(KEY, async () => {
      const current = await read();
      if (current.revision !== expectedRevision) {
        throw new Error('VOICE_SETTINGS_CONFLICT');
      }
      const next = decode({ ...current, ...patch, revision: current.revision + 1 });
      signal?.throwIfAborted();
      await docs.write(KEY, JSON.stringify(next));
      return next;
    });
  };
  return { read, save };
}
