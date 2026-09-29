import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_ANIMATED_PETS,
  DEFAULT_DESKTOP_PET,
  DESKTOP_PETS,
  desktopPetMotionProfileOf,
} from '../src/browser.js';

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

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '动作解析器拒绝遗留版本字段 %s',
    (field) => {
      const motion = BUILT_IN_ANIMATED_PETS[0]?.motion;
      expect(desktopPetMotionProfileOf({ ...motion, [field]: 2 })).toBeUndefined();
      expect(desktopPetMotionProfileOf({ ...motion, metadata: { [field]: 2 } })).toBeUndefined();
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '动作解析器拒绝动作项里的遗留版本字段 %s',
    (field) => {
      const motion = BUILT_IN_ANIMATED_PETS[0]?.motion;
      expect(
        desktopPetMotionProfileOf({
          ...motion,
          actions: motion?.actions.map((action, index) =>
            index === 0 ? { ...action, [field]: 2 } : action,
          ),
        }),
      ).toBeUndefined();
      expect(
        desktopPetMotionProfileOf({
          ...motion,
          actions: motion?.actions.map((action, index) =>
            index === 0 ? { ...action, metadata: { [field]: 2 } } : action,
          ),
        }),
      ).toBeUndefined();
    },
  );
});
