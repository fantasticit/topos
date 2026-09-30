import { describe, expect, it } from 'vitest';

import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '@topos/plugin-memory';

import { capabilityStatesOf } from '@/host-capabilities.js';

import { CAPABILITY_BLOCKS } from './capability-fixture.js';

function memoryState(bindings: Readonly<Record<string, string>> = {}) {
  const state = capabilityStatesOf({
    blocks: CAPABILITY_BLOCKS,
    env: {},
    disabled: new Set(),
    modelBindings: bindings,
  }).find((item) => item.id === 'memory');
  if (state === undefined) {
    throw new Error('记忆能力不在清单中');
  }
  return state;
}

describe('记忆能力的可选模型槽', () => {
  it('embedding 与整理器由记忆插件声明，且均为可选增强', () => {
    const block = CAPABILITY_BLOCKS.find((item) => item.id === 'memory');

    expect(block?.models).toEqual([MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT]);
    expect(block?.models?.every((slot) => slot.optional === true)).toBe(true);
  });

  it('可选槽未配置时基础记忆仍正常启用，不显示缺少配置', () => {
    const state = memoryState();

    expect(state.enabled).toBe(true);
    expect(state.needsConfig).toBeUndefined();
    expect(state.models?.map((model) => model.profileId)).toEqual([null, null]);
  });

  it('配置可选槽后仍把所选档案反馈给控制面', () => {
    const state = memoryState({ [MEMORY_EMBEDDING_MODEL_SLOT.key]: 'embedding-profile' });

    expect(state.needsConfig).toBeUndefined();
    expect(
      state.models?.find((model) => model.key === MEMORY_EMBEDDING_MODEL_SLOT.key)?.profileId,
    ).toBe('embedding-profile');
  });
});
