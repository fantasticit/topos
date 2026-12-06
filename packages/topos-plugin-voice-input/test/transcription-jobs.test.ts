import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { createVoiceControl } from '@/control.js';
import { VoiceServiceError } from '@/transcription.js';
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
    modelCalls: {
      invokeSelected: invoke,
      selectSource: async () => ({ sourceName: 'Fixture' }),
    } as unknown as PluginModelCallAccess,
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

it('就绪与来源取自宿主自动挑选；失败回报来源与原文，原文不落盘', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'q4-voice-'));
  const runtime = createProcessContext({ home, homedir: home });
  let source: string | undefined = undefined;
  const invokeSelected = vi.fn(async () => {
    throw new VoiceServiceError('VOICE_HTTP_429', 'HTTP 429 quota');
  });
  const context = {
    home,
    runtime,
    userId: 'first',
    modelCalls: {
      invokeSelected,
      selectSource: async () => (source === undefined ? undefined : { sourceName: source }),
    } as unknown as PluginModelCallAccess,
  };
  const control = createVoiceControl();
  try {
    expect(await control.handle(context, 'voice-input.readiness', {})).toMatchObject({
      ready: false,
      transcriptionReady: false,
    });
    source = 'Fixture';
    expect(await control.handle(context, 'voice-input.readiness', {})).toMatchObject({
      ready: true,
      source: 'Fixture',
    });
    const result = await control.handle(context, 'voice-input.transcription.start', {
      id: 'failing',
      audioBase64: 'AQ==',
      mediaType: 'audio/wav',
    });
    expect(result).toEqual({
      id: 'failing',
      state: 'failed',
      reason: 'VOICE_HTTP_429',
      source: 'Fixture',
      detail: 'HTTP 429 quota',
    });
    expect(
      await control.handle(context, 'voice-input.transcription.read', { id: 'failing' }),
    ).toEqual({ id: 'failing', state: 'failed', reason: 'VOICE_HTTP_429' });
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
