import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
import { createTranscriptionFlow } from '@/surface/transcription-flow.js';

it('激活贡献将输入区入口、真实控制面与用户数据接成可审阅的转写流程', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'voice-wire-'));
  const runtime = createProcessContext({ home, homedir: home });
  const controls = new Map<
    string,
    {
      handle(
        context: PluginControlContext,
        method: string,
        params: Record<string, unknown>,
      ): Promise<unknown>;
    }
  >();
  const surfaces = new Map<string, unknown>();
  const invoke = vi.fn().mockResolvedValue('会议结论');
  const context = {
    home,
    runtime,
    userId: 'member',
    workspaceId: 'workspace',
    modelCalls: {
      invokeSelected: invoke,
      selectSource: async () => ({ sourceName: '来源甲' }),
    },
  } as unknown as PluginControlContext;
  try {
    await plugin.activate({
      register(kind: string, id: string, value: never) {
        if (kind === 'surface') {
          surfaces.set(id, value);
        }
        if (kind === 'control') {
          controls.set(id, value);
        }
        return { dispose() {} };
      },
    } as never);
    expect(surfaces.get('voice-transcription')).toMatchObject({
      export: 'mountVoiceTranscription',
    });
    const callControl = (method: string, params: Record<string, unknown> = {}) =>
      controls.get(method)!.handle(context, method, params);
    const ticket = { draftId: 'draft', revision: 0, capture: 1, from: 0, to: 0 };
    const call = vi.fn(async (method: string, _params?: unknown) =>
      method === 'composer.captureInput' ? { ticket } : { accepted: true },
    );
    const flow = createTranscriptionFlow({ call, callControl }, () => 'transcription');
    expect(await callControl('voice-input.readiness')).toMatchObject({
      ready: true,
      source: '来源甲',
    });
    await flow.start(
      async () => ({ audioBase64: 'AQID', mediaType: 'audio/wav', language: 'auto' }),
      { finish: () => 'apply' },
    );
    expect(flow.read()).toMatchObject({ phase: 'applied', source: '来源甲' });
    expect(call).toHaveBeenLastCalledWith('composer.applyInput', { ticket, text: '会议结论' });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(await callControl('voice-input.transcription.read', { id: 'transcription' })).toEqual({
      id: 'transcription',
      state: 'completed',
    });
    expect(await callControl('voice-input.library.read')).toMatchObject({
      historyEnabled: false,
      history: [],
    });
    expect(call).toHaveBeenCalledTimes(2);
    flow.dispose();
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
