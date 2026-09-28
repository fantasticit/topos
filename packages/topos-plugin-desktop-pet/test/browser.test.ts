import { describe, expect, it } from 'vitest';

import { BUILT_IN_ANIMATED_PETS, DEFAULT_DESKTOP_PET, DESKTOP_PETS } from '../src/browser.js';

describe('桌面宠物插件内置目录', () => {
  it('由插件提供全部 20 只高帧宠物，不包含 v1 降级项', () => {
    expect(DESKTOP_PETS).toHaveLength(20);
    expect(DEFAULT_DESKTOP_PET.id).toBe('mai-senpai');
    expect(BUILT_IN_ANIMATED_PETS.every((pet) => pet.schemaVersion === 2)).toBe(true);
    expect(BUILT_IN_ANIMATED_PETS.every((pet) => pet.motion.renderer === 'topos-webgl-v2')).toBe(
      true,
    );
    expect(
      BUILT_IN_ANIMATED_PETS.every(
        (pet) =>
          pet.motion.actions.length === 9 &&
          pet.motion.actions.every(
            (action) => action.fps >= 24 && action.textureFrameCount >= action.fps,
          ),
      ),
    ).toBe(true);
    expect(DESKTOP_PETS.some((pet) => pet.id.includes('v1'))).toBe(false);
  });
});
