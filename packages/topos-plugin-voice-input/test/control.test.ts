import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { voiceControl } from '@/control.js';

describe('语音控制面', () => {
  it('真实用户存储隔离，启用不可用且不破坏已保存语言', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-voice-'));
    const runtime = createProcessContext({ home, homedir: home });
    const context = { home, runtime, userId: 'u1' };
    const call = (method: string, params = {}) => voiceControl.handle(context, method, params);
    try {
      expect(await call('voice-input.readiness')).toMatchObject({ ready: false });
      await call('voice-input.settings.save', { expectedRevision: 0, patch: { language: 'en' } });
      await expect(
        call('voice-input.settings.save', { expectedRevision: 1, patch: { enabled: true } }),
      ).rejects.toMatchObject({ code: 'VOICE_PROVIDER_UNAVAILABLE' });
      expect(await call('voice-input.settings.read')).toMatchObject({
        value: { language: 'en', enabled: false, revision: 1 },
        availability: 'not-connected',
      });
      expect(
        await voiceControl.handle({ ...context, userId: 'u2' }, 'voice-input.settings.read', {}),
      ).toMatchObject({ value: { language: 'auto', revision: 0 } });
    } finally {
      await runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
