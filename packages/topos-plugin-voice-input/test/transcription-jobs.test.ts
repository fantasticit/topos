import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { createVoiceControl } from '@/control.js';
import type { PluginModelCallAccess } from '@topos/plugin-node-api';

it('真实控制入口隔离用户并阻止重复付费，取消阻止迟到结果交付', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'q4-voice-'));
  const runtime = createProcessContext({ home, homedir: home });
  let complete!: (text: string) => void;
  let started!: () => void;
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  const invoke = vi.fn(async () => {
    started();
    return new Promise<string>((resolve) => {
      complete = resolve;
    });
  });
  const context = {
    home,
    runtime,
    userId: 'first',
    modelCalls: { invoke } as unknown as PluginModelCallAccess,
  };
  const control = createVoiceControl();
  const call = (method: string, params: Record<string, unknown>) =>
    control.handle(context, method, params);
  try {
    const pending = call('voice-input.transcription.start', {
      id: 'operation',
      audioBase64: 'AQ==',
      mediaType: 'audio/wav',
    });
    await begun;
    await expect(
      call('voice-input.transcription.start', {
        id: 'operation',
        audioBase64: 'AQ==',
        mediaType: 'audio/wav',
      }),
    ).rejects.toMatchObject({ code: 'VOICE_REQUEST_ACTIVE' });
    expect(
      await control.handle({ ...context, userId: 'second' }, 'voice-input.transcription.read', {
        id: 'operation',
      }),
    ).toBe(null);
    expect(await call('voice-input.transcription.cancel', { id: 'operation' })).toEqual({
      cancelled: true,
    });
    complete('late');
    await expect(pending).resolves.toMatchObject({ state: 'cancelled' });
    expect(await call('voice-input.transcription.read', { id: 'operation' })).toEqual({
      id: 'operation',
      state: 'cancelled',
    });
    await call('voice-input.transcription.start', {
      id: 'operation',
      audioBase64: 'AQ==',
      mediaType: 'audio/wav',
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
