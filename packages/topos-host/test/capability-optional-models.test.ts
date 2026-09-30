import { describe, expect, it } from 'vitest';

import { capabilityBlocksFromManifests, capabilityStatesOf } from '@/host-capabilities.js';

import { syntheticPluginManifest } from './synthetic-plugin.js';

const PRIMARY_SLOT = {
  key: 'fixture.optional-primary',
  title: '可选主模型',
  hint: '可选增强。',
  optional: true,
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
  },
};
const SECONDARY_SLOT = {
  ...PRIMARY_SLOT,
  key: 'fixture.optional-secondary',
  title: '可选辅助模型',
};
const BLOCKS = capabilityBlocksFromManifests([
  syntheticPluginManifest({
    id: '@fixture/optional-models',
    key: 'optional-models',
    modelSlots: [PRIMARY_SLOT, SECONDARY_SLOT],
  }),
]);

function optionalState(bindings: Readonly<Record<string, string>> = {}) {
  const state = capabilityStatesOf({
    blocks: BLOCKS,
    env: {},
    disabled: new Set(),
    modelBindings: bindings,
  }).find((item) => item.id === 'optional-models');
  if (state === undefined) {
    throw new Error('合成能力不在清单中');
  }
  return state;
}

describe('清单声明的可选模型槽', () => {
  it('多个模型槽均可声明为可选增强', () => {
    const block = BLOCKS[0];

    expect(block?.models?.map((slot) => slot.key)).toEqual([PRIMARY_SLOT.key, SECONDARY_SLOT.key]);
    expect(block?.models?.every((slot) => slot.optional === true)).toBe(true);
  });

  it('可选槽未配置时插件仍正常启用，不显示缺少配置', () => {
    const state = optionalState();

    expect(state.enabled).toBe(true);
    expect(state.needsConfig).toBeUndefined();
    expect(state.models?.map((model) => model.profileId)).toEqual([null, null]);
  });

  it('配置可选槽后把所选档案反馈给控制面', () => {
    const state = optionalState({ [PRIMARY_SLOT.key]: 'primary-profile' });

    expect(state.needsConfig).toBeUndefined();
    expect(state.models?.find((model) => model.key === PRIMARY_SLOT.key)?.profileId).toBe(
      'primary-profile',
    );
  });
});
