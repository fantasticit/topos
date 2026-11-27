import { describe, expect, it } from 'vitest';
import { createVoiceSettings } from '@/settings.js';
import type { DocStore } from '@topos/core';

describe('语音设置的真实未连接状态', () => {
  it('没有引擎时不允许启用，冲突与损坏不覆盖持久数据', async () => {
    let stored: string | null = null;
    const docs = {
      read: async () => stored,
      write: async (_key: string, value: string) => {
        stored = value;
      },
      exists: async () => stored !== null,
      delete: async () => {
        stored = null;
        return true;
      },
      list: async () => [],
      runExclusive: async <T>(_key: string, work: () => Promise<T>) => work(),
    } as DocStore;
    const settings = createVoiceSettings(docs);
    expect(await settings.read()).toMatchObject({ enabled: false, revision: 0 });
    await expect(settings.save(0, { enabled: true })).rejects.toThrow('VOICE_PROVIDER_UNAVAILABLE');
    expect(stored).toBe(null);
    expect(await settings.save(0, { language: 'en' })).toMatchObject({
      enabled: false,
      language: 'en',
      revision: 1,
    });
    await expect(settings.save(0, { language: 'zh-CN' })).rejects.toThrow(
      'VOICE_SETTINGS_CONFLICT',
    );
    stored = '{';
    await expect(settings.save(1, { language: 'auto' })).rejects.toThrow();
    expect(stored).toBe('{');
  });
});
