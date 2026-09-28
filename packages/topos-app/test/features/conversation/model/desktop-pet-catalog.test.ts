import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DESKTOP_PET,
  DESKTOP_PETS,
  desktopPetChoices,
} from '@topos/plugin-desktop-pet/browser';

describe('桌面宠物插件目录', () => {
  it('不暴露 v1 桌面宠物，默认选择首只高帧宠物', () => {
    expect(DEFAULT_DESKTOP_PET.id).toBe('mai-senpai');
    expect(DESKTOP_PETS).toHaveLength(20);
    expect(DESKTOP_PETS.some((pet) => pet.id.includes('v1'))).toBe(false);
    expect(
      DESKTOP_PETS.every((pet) => pet.motion.actions.every((action) => action.fps === 24)),
    ).toBe(true);
  });

  it('内置宠物与用户目录同 ID 时只保留插件内置版本', () => {
    const choices = desktopPetChoices([
      {
        ...DEFAULT_DESKTOP_PET,
        name: '用户目录中的旧副本',
        origin: 'user',
      },
    ]);

    expect(choices.filter((pet) => pet.id === 'mai-senpai')).toHaveLength(1);
    expect(choices.find((pet) => pet.id === 'mai-senpai')?.name).toBe('麻衣学姐');
  });
});
