import { describe, expect, it } from 'vitest';

import { BUILT_IN_ANIMATED_PETS, DEFAULT_DESKTOP_PET, DESKTOP_PETS } from '../src/browser.js';

describe('桌面宠物插件内置目录', () => {
  it('由插件提供全部 20 只高帧宠物，不向运行时泄漏资产版本', () => {
    expect(DESKTOP_PETS).toHaveLength(20);
    expect(DEFAULT_DESKTOP_PET.id).toBe('mai-senpai');
    expect(
      BUILT_IN_ANIMATED_PETS.every(
        (pet) => !('schemaVersion' in pet) && !('spriteVersionNumber' in pet),
      ),
    ).toBe(true);
    expect(BUILT_IN_ANIMATED_PETS.every((pet) => pet.motion.renderer === 'topos-webgl')).toBe(true);
    expect(
      BUILT_IN_ANIMATED_PETS.every(
        (pet) => !('schemaVersion' in pet.motion) && !/v\d$/u.test(pet.motion.renderer),
      ),
    ).toBe(true);
    expect(
      BUILT_IN_ANIMATED_PETS.every(
        (pet) =>
          pet.motion.actions.length === 9 &&
          pet.motion.actions.every(
            (action) => action.fps >= 24 && action.textureFrameCount >= action.fps,
          ),
      ),
    ).toBe(true);
  });
});
