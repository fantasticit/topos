import { describe, expect, it } from 'vitest';

import { migrate } from '@/migrate.js';

const LEGACY_PREFERENCES = {
  version: 1,
  visible: false,
  independent: true,
  selectedPetId: 'urban-witch',
  scale: 1.4,
};

describe('桌面宠物 owner 偏好迁移', () => {
  it('新 owner 文档缺失时整体迁移旧文档并声明根 cleanup', () => {
    expect(
      migrate({
        sources: {
          'legacy-desktop-pet-preferences': { '': LEGACY_PREFERENCES },
          'desktop-pet-owner-settings': {},
        },
      }),
    ).toEqual({
      writes: [
        {
          target: { locator: 'doc:plugin-settings/desktop-pet.json', selector: '' },
          value: LEGACY_PREFERENCES,
        },
      ],
      secretWrites: [],
      cleanup: [{ sourceId: 'legacy-desktop-pet-preferences', selector: '' }],
    });
  });

  it('新 owner 文档已有值时优先保留新值，但仍清理旧文档', () => {
    const owner = { ...LEGACY_PREFERENCES, selectedPetId: 'mai-senpai' };

    expect(
      migrate({
        sources: {
          'legacy-desktop-pet-preferences': { '': LEGACY_PREFERENCES },
          'desktop-pet-owner-settings': { '': owner },
        },
      }),
    ).toEqual({
      writes: [],
      secretWrites: [],
      cleanup: [{ sourceId: 'legacy-desktop-pet-preferences', selector: '' }],
    });
  });

  it('旧文档缺失时不产生写入或 cleanup', () => {
    expect(
      migrate({
        sources: {
          'legacy-desktop-pet-preferences': {},
          'desktop-pet-owner-settings': {},
        },
      }),
    ).toEqual({ writes: [], secretWrites: [], cleanup: [] });
  });
});
