import { describe, expect, it } from 'vitest';

import { appearanceSnapshotOf } from '@/surface/model.js';

const APPEARANCE = {
  scheme: 'dark',
  font: 'sans-serif',
  typeSize: 14,
  monoFont: 'monospace',
  codeSize: 13,
  motion: 'reduce',
  fontSmoothing: true,
  themeId: 'theme-one',
};

describe('外观 surface DTO', () => {
  it('保留合法状态并逐项丢弃坏主题包', () => {
    expect(
      appearanceSnapshotOf({
        appearance: APPEARANCE,
        themePacks: [
          { id: 'theme-one', name: '主题一', origin: 'user', appearance: 'dark' },
          { id: 'broken' },
        ],
      }),
    ).toEqual({
      appearance: APPEARANCE,
      themePacks: [{ id: 'theme-one', name: '主题一', origin: 'user', appearance: 'dark' }],
    });
  });

  it.each([
    null,
    {},
    { appearance: { ...APPEARANCE, scheme: 'system' }, themePacks: [] },
    { appearance: { ...APPEARANCE, typeSize: '14' }, themePacks: [] },
  ])('拒绝不完整或不合规的外观状态', (value) => {
    expect(appearanceSnapshotOf(value)).toBeNull();
  });
});
