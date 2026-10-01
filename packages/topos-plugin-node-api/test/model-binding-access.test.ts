import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  PLUGIN_MODEL_BINDINGS_CONFIG_KEY,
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
    purpose: 'image-generation',
    inputModalities: ['text'],
    outputModalities: ['image'],
    defaults: { purpose: 'image-generation' },
    fillUsage: [],
  });
  return selectModelBinding(profile, 'fixture.image', 'image-1')!;
}

describe('插件通用模型绑定资源', () => {
  it('按槽键只读解析档案与密钥，不把整份配置文档交给插件', () => {
    const access = createPluginModelBindingAccess(modelDoc());

    expect(access.resolve('fixture.image')).toMatchObject({
      profile: { id: 'image-1', baseUrl: 'http://127.0.0.1:4010/v1' },
      apiKey: 'secret',
    });
    expect(access.resolve('fixture.missing')).toBeUndefined();
    expect('models' in access).toBe(false);
  });

  it('可按本轮激活槽收窄，未获准的现有绑定也解析不到', () => {
    const denied = createPluginModelBindingAccess(modelDoc(), new Set());
    const allowed = createPluginModelBindingAccess(modelDoc(), new Set(['fixture.image']));

    expect(denied.resolve('fixture.image')).toBeUndefined();
    expect(allowed.resolve('fixture.image')?.profile.id).toBe('image-1');
  });

  it('从 AgentConfig 的通用口袋读取，缺失时明确降级', () => {
    const access = createPluginModelBindingAccess(modelDoc());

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
