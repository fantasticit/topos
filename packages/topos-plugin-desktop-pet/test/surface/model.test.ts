import { describe, expect, it } from 'vitest';

import { DEFAULT_DESKTOP_PET_PREFERENCES } from '@/preferences.js';
import { desktopPetPreferencesOf } from '@/surface/model.js';

describe('桌面宠物设置面偏好解码', () => {
  it('拒绝 owner 缩放契约之外的控制面响应', () => {
    expect(
      desktopPetPreferencesOf({
        version: 1,
        visible: true,
        independent: false,
        selectedPetId: 'mai-senpai',
        scale: 4.01,
      }),
    ).toBe(DEFAULT_DESKTOP_PET_PREFERENCES);
  });

  it('与存储和控制面共用 owner decoder，拒绝空宠物标识', () => {
    expect(
      desktopPetPreferencesOf({
        version: 1,
        visible: true,
        independent: false,
        selectedPetId: '   ',
        scale: 1,
      }),
    ).toBe(DEFAULT_DESKTOP_PET_PREFERENCES);
  });
});
