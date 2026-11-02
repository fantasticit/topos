import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@topos/core';
import type { AuxiliaryModelTransportFactory } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import * as nodeApi from '@/index.js';
import {
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY,
  createAuxiliaryModelBindingAccess,
  createPluginModelBindingAccess,
  createPluginModelBindingStatus,
  pluginExtensionSlotAccessOf,
  pluginModelBindingStatusOf,
} from '@/index.js';

function modelDoc() {
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'channel-1',
      displayName: '本地模型',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:4010/v1',
      auth: 'bearer',
    },
    'secret',
  );
  const profile = upsertModelProfile(channel, {
    id: 'image-1',
    channelId: 'channel-1',
    displayName: '图像模型',
    remoteModelId: 'image-1',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['image'],
    defaults: { purpose: 'chat' },
    fillUsage: [],
  });
  return selectModelBinding(profile, 'fixture.image', 'image-1')!;
}

const unsupportedTransport: AuxiliaryModelTransportFactory = () => ({ id: 'unsupported' });

describe('插件通用模型绑定资源', () => {
  it('组合根内部的解析面按槽键解析档案与密钥，但不暴露 transport 封装方法', () => {
    const access = createPluginModelBindingAccess(modelDoc(), new Set(['fixture.image']));

    expect(access.resolve('fixture.image')).toMatchObject({
      profile: { id: 'image-1', baseUrl: 'http://127.0.0.1:4010/v1' },
      apiKey: 'secret',
    });
    expect(access.resolve('fixture.missing')).toBeUndefined();
    expect('models' in access).toBe(false);
    expect('embedding' in access).toBe(false);
    expect('completePrompt' in access).toBe(false);
  });

  it('必须按本轮槽键收窄并快照 allowlist，未授权时 transport 零调用', () => {
    const transportFor = vi.fn(unsupportedTransport);
    const allowedKeys = new Set<string>();
    const denied = createAuxiliaryModelBindingAccess(modelDoc(), transportFor, allowedKeys);
    allowedKeys.add('fixture.image');

    expect(denied.embedding('fixture.image')).toBeUndefined();
    expect(denied.completePrompt('fixture.image')).toBeUndefined();
    expect(transportFor).not.toHaveBeenCalled();
  });

  it('按槽键把向量与文本补全收窄为通用端口，协议与凭据仍只交给组合根传输', async () => {
    const received: unknown[] = [];
    const transportFor: AuxiliaryModelTransportFactory = (profile, apiKey) => {
      received.push({ profile: profile.id, apiKey });
      return {
        id: 'auxiliary',
        embed: async ({ input }) => input.map(() => [0.25]),
        completePrompt: async ({ prompt }) => `完成：${prompt}`,
      };
    };
    const access = createAuxiliaryModelBindingAccess(
      modelDoc(),
      transportFor,
      new Set(['fixture.image']),
    );

    await expect(access.embedding('fixture.image')?.embed(['甲'])).resolves.toEqual([[0.25]]);
    await expect(access.completePrompt('fixture.image')?.('整理')).resolves.toBe('完成：整理');
    expect(received).toEqual([
      { profile: 'image-1', apiKey: 'secret' },
      { profile: 'image-1', apiKey: 'secret' },
    ]);
    expect(access.embedding('fixture.missing')).toBeUndefined();
    expect(access.completePrompt('fixture.missing')).toBeUndefined();
  });

  it('辅助模型调用面不再带明文解析方法', () => {
    const access = createAuxiliaryModelBindingAccess(
      modelDoc(),
      unsupportedTransport,
      new Set(['fixture.image']),
    );

    expect(Object.keys(access).sort()).toEqual(['bind', 'completePrompt', 'embedding']);
  });

  it('共享口袋的状态面只回答布尔，按本轮槽键快照收窄，交不出任何密钥', () => {
    const allowedKeys = new Set(['fixture.image']);
    const status = createPluginModelBindingStatus(modelDoc(), allowedKeys);
    allowedKeys.clear();

    expect(Object.keys(status)).toEqual(['isBound']);
    expect(Object.isFrozen(status)).toBe(true);
    expect(status.isBound('fixture.image')).toBe(true);
    expect(status.isBound('fixture.missing')).toBe(false);
    expect(JSON.stringify([status.isBound('fixture.image'), status])).not.toContain('secret');
    expect(createPluginModelBindingStatus(modelDoc(), new Set()).isBound('fixture.image')).toBe(
      false,
    );
  });

  it('只从新键读取状态面；旧键与形状不符的值一律当作没有', () => {
    const status = createPluginModelBindingStatus(modelDoc(), new Set(['fixture.image']));

    expect(pluginModelBindingStatusOf({})).toBeUndefined();
    expect(
      pluginModelBindingStatusOf({
        extensions: { [PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY]: status },
      }),
    ).toBe(status);
    expect(
      pluginModelBindingStatusOf({
        extensions: {
          'topos.platform.model-bindings': { resolve: () => ({ profile: {}, apiKey: 'x' }) },
        },
      }),
    ).toBeUndefined();
    expect(
      pluginModelBindingStatusOf({
        extensions: { [PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY]: { resolve: () => undefined } },
      }),
    ).toBeUndefined();
  });

  it('包入口不再导出共享明文解析口袋的键与读取器', () => {
    expect(PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY).toBe('topos.platform.model-binding-status');
    expect('PLUGIN_MODEL_BINDINGS_CONFIG_KEY' in nodeApi).toBe(false);
    expect('pluginModelBindingAccessOf' in nodeApi).toBe(false);
  });

  it('从 AgentConfig 的通用口袋读取扩展槽访问面', () => {
    const access = Object.freeze({ consumers: () => Object.freeze([]) });

    expect(pluginExtensionSlotAccessOf({})).toBeUndefined();
    expect(
      pluginExtensionSlotAccessOf({
        extensions: { [PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]: access },
      }),
    ).toBe(access);
  });
});

it('通用协议调用按允许槽绑定，调用时才交付凭据和入参', async () => {
  const adapter = vi.fn(
    async (binding: nodeApi.PluginResolvedModelBinding, input: string, signal?: AbortSignal) => ({
      key: binding.apiKey,
      input,
      signal,
    }),
  );
  const access = createAuxiliaryModelBindingAccess(
    modelDoc(),
    unsupportedTransport,
    new Set(['fixture.image']),
  );
  expect(access.bind('other', adapter)).toBeUndefined();
  const call = access.bind('fixture.image', adapter)!;
  expect(adapter).not.toHaveBeenCalled();
  const signal = new AbortController().signal;
  expect(await call('request', signal)).toEqual({ key: 'secret', input: 'request', signal });
});
