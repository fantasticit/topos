import { describe, expect, it } from 'vitest';

import { capabilityBlocksFromManifests } from '@/host-capabilities.js';
import { capabilityStatesOf, type CapabilityResolution } from '@/host-capabilities.js';

import { syntheticPluginManifest } from './synthetic-plugin.js';

const READER_SLOT = {
  key: 'fixture.reader-model',
  title: '读取模型',
  hint: '用于读取。',
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
  },
};
const WRITER_SLOT = {
  key: 'fixture.writer-model',
  title: '写入模型',
  hint: '用于写入。',
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
  },
};
const BLOCKS = capabilityBlocksFromManifests([
  syntheticPluginManifest({
    id: '@fixture/model-reader',
    key: 'model-reader',
    modelSlots: [READER_SLOT],
  }),
  syntheticPluginManifest({
    id: '@fixture/model-writer',
    key: 'model-writer',
    modelSlots: [WRITER_SLOT],
  }),
  syntheticPluginManifest({ id: '@fixture/plain', key: 'plain' }),
]);

function stateOf(input: Omit<CapabilityResolution, 'blocks'>, id: string) {
  const found = capabilityStatesOf({ blocks: BLOCKS, ...input }).find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`合成能力 ${id} 不在解析结果里`);
  }
  return found;
}

describe('清单声明的模型槽', () => {
  it('每个插件只投影自己声明的模型槽', () => {
    expect(
      stateOf({ env: {}, disabled: new Set() }, 'model-reader').models?.map((one) => one.key),
    ).toEqual([READER_SLOT.key]);
    expect(
      stateOf({ env: {}, disabled: new Set() }, 'model-writer').models?.map((one) => one.key),
    ).toEqual([WRITER_SLOT.key]);
  });

  it('停用只影响被点的插件，且停用时不提示缺少配置', () => {
    const reader = stateOf({ env: {}, disabled: new Set(['model-reader']) }, 'model-reader');
    const writer = stateOf({ env: {}, disabled: new Set(['model-reader']) }, 'model-writer');

    expect(reader.enabled).toBe(false);
    expect(reader.needsConfig).toBeUndefined();
    expect(reader.models).toHaveLength(1);
    expect(writer.enabled).toBe(true);
  });

  it('只绑定一格不会让另一格误判为已配置', () => {
    const input = {
      env: {},
      disabled: new Set<string>(),
      modelBindings: { [READER_SLOT.key]: 'reader-profile' },
    };

    expect(stateOf(input, 'model-reader').needsConfig).toBeUndefined();
    expect(stateOf(input, 'model-reader').models?.[0]?.profileId).toBe('reader-profile');
    expect(stateOf(input, 'model-writer').needsConfig).toBeDefined();
  });

  it('没有模型槽的插件不出现模型配置状态', () => {
    const state = stateOf({ env: {}, disabled: new Set() }, 'plain');

    expect(state.needsConfig).toBeUndefined();
    expect(state.models).toBeUndefined();
  });
});
