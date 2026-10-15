import { describe, expect, it } from 'vitest';

import { modelSlotsOfManifest } from '@/plugin-model-slots.js';

import { syntheticPluginManifest } from './synthetic-plugin.js';

describe('清单模型槽 → 宿主模型绑定', () => {
  it('title 投影为 label，保留 hint 与可选标记', () => {
    const slots = modelSlotsOfManifest(
      syntheticPluginManifest({
        id: '@fixture/image',
        key: 'image',
        modelSlots: [
          {
            key: 'fixture.image',
            title: '图像模型',
            hint: '图片会发送到该模型。',
            optional: true,
            requirements: { anyOf: [{ purpose: 'chat', inputModalities: ['image'] }] },
          },
        ],
      }),
    );

    expect(slots).toEqual([
      {
        key: 'fixture.image',
        label: '图像模型',
        hint: '图片会发送到该模型。',
        optional: true,
        requirements: { anyOf: [{ purpose: 'chat', inputModalities: ['image'] }] },
      },
    ]);
  });

  it('形状不合法的模型槽当场拒绝，不静默挑掉', () => {
    for (const slot of [
      'not-an-object',
      { key: 'k', title: 't', requirements: { anyOf: [] } },
      { key: ' ', title: 't', requirements: { anyOf: [{ purpose: 'chat' }] } },
      { key: 'k', title: 't', hint: '', requirements: { anyOf: [{ purpose: 'chat' }] } },
    ]) {
      expect(() =>
        modelSlotsOfManifest(
          syntheticPluginManifest({ id: '@fixture/bad', key: 'bad', modelSlots: [slot] }),
        ),
      ).toThrow(TypeError);
    }
  });
});
