import { expect, it, vi } from 'vitest';
import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@topos/core';
import type { ToposHost } from '@/host.js';
import { createControlModelCalls } from '@/plugin-model-calls.js';
import type { OwnedPluginContribution } from '@topos/plugin-runtime';
vi.mock('@/plugin-model-status.js', () => ({ isPluginModelBound: async () => true }));
vi.mock('@/plugin-model-slots.js', () => ({
  pluginModelSlots: () => [
    {
      key: 'fixture.owned',
      requirements: {
        anyOf: [
          { purpose: 'fixture-purpose', inputModalities: ['audio'], outputModalities: ['text'] },
        ],
      },
    },
  ],
}));
const current = vi.hoisted(() => ({ doc: undefined as unknown }));
vi.mock('@/model-doc.js', () => ({ readModelDoc: async () => current.doc }));
it('宿主 RPC 模型端口现读绑定、拒绝冒领、绑定调用期取消信号', async () => {
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'source',
      displayName: 'source',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1/v1',
      auth: 'bearer',
    },
    'private',
  );
  const profile = upsertModelProfile(channel, {
    id: 'model',
    channelId: 'source',
    displayName: 'model',
    remoteModelId: 'remote',
    purpose: 'fixture-purpose',
    inputModalities: ['audio'],
    outputModalities: ['text'],
    defaults: { purpose: 'fixture-purpose' },
    fillUsage: [],
  });
  current.doc = selectModelBinding(profile, 'fixture.owned', 'model');
  const registry = {
    manifestOf: () => ({ capability: { modelSlots: [{ key: 'fixture.owned' }] } }),
    generationState: () => 'active',
  };
  const host = { pluginContributions: registry, process: { docs: {} } } as unknown as ToposHost;
  const record = {
    plugin: { id: '@fixture/owner', version: '1.0.0', generation: 1 },
    value: { modelSlots: ['fixture.owned'] },
  } as unknown as OwnedPluginContribution;
  const abort = new AbortController();
  const calls = createControlModelCalls(host, record, abort.signal);
  const adapter = vi.fn(async (binding: { apiKey: string }) => binding.apiKey);
  await expect(calls.invoke('fixture.owned', adapter, {})).resolves.toBe('private');
  await expect(calls.invoke('fixture.other', adapter, {})).rejects.toThrow('MODEL_SLOT_NOT_OWNED');
  abort.abort();
  await expect(calls.invoke('fixture.owned', adapter, {})).rejects.toThrow();
  expect(adapter).toHaveBeenCalledTimes(1);
  expect(() =>
    createControlModelCalls(host, { ...record, value: { modelSlots: ['fixture.other'] } }),
  ).toThrow('PLUGIN_MODEL_SLOT_NOT_OWNED');
});
