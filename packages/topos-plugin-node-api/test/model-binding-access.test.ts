import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@topos/core';
import type { AuxiliaryModelTransportFactory } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import {
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  PLUGIN_MODEL_BINDINGS_CONFIG_KEY,
  createAuxiliaryModelBindingAccess,
  createPluginModelBindingAccess,
  pluginExtensionSlotAccessOf,
  pluginModelBindingAccessOf,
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
  it('legacy access 按槽键解析档案与密钥，但不暴露新的 transport 封装方法', () => {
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
    const allowed = createAuxiliaryModelBindingAccess(
      modelDoc(),
      transportFor,
      new Set(['fixture.image']),
    );
    allowedKeys.add('fixture.image');

    expect(denied.resolve('fixture.image')).toBeUndefined();
    expect(denied.embedding('fixture.image')).toBeUndefined();
    expect(denied.completePrompt('fixture.image')).toBeUndefined();
    expect(allowed.resolve('fixture.image')?.profile.id).toBe('image-1');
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

  it('从 AgentConfig 的通用口袋读取，缺失时明确降级', () => {
    const access = createPluginModelBindingAccess(modelDoc(), new Set(['fixture.image']));

    expect(pluginModelBindingAccessOf({})).toBeUndefined();
    expect(
      pluginModelBindingAccessOf({
        extensions: { [PLUGIN_MODEL_BINDINGS_CONFIG_KEY]: access },
      }),
    ).toBe(access);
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
