import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_ANIMATED_PETS,
  DESKTOP_PET_LIST_CONTROL_METHOD,
  DESKTOP_PET_SCALE_MAX,
  DESKTOP_PET_SCALE_MIN,
  DEFAULT_DESKTOP_PET,
  DESKTOP_PETS,
  clampDesktopPetScale,
  desktopPetChoiceOf,
  desktopPetMotionProfileOf,
  isDesktopPetScale,
  standalonePetContentSize,
} from '../src/browser.js';

describe('桌面宠物插件内置目录', () => {
  it('浏览器入口公开 owner 的目录控制方法', () => {
    expect(DESKTOP_PET_LIST_CONTROL_METHOD).toBe('desktop-pet.pets.list');
  });

  it('由插件统一裁决宿主、偏好与设置面使用的缩放范围', () => {
    expect([DESKTOP_PET_SCALE_MIN, DESKTOP_PET_SCALE_MAX]).toEqual([0.7, 4]);
    expect([
      isDesktopPetScale(DESKTOP_PET_SCALE_MIN),
      isDesktopPetScale(DESKTOP_PET_SCALE_MAX),
      isDesktopPetScale(DESKTOP_PET_SCALE_MIN - 0.01),
      isDesktopPetScale(DESKTOP_PET_SCALE_MAX + 0.01),
      isDesktopPetScale(Number.NaN),
    ]).toEqual([true, true, false, false, false]);
    expect([
      clampDesktopPetScale(0),
      clampDesktopPetScale(8),
      clampDesktopPetScale(Number.NaN),
      standalonePetContentSize(2),
    ]).toEqual([DESKTOP_PET_SCALE_MIN, DESKTOP_PET_SCALE_MAX, 1, 384]);
  });

  it('由插件统一解码跨窗口与控制面传入的宠物资产', () => {
    const pet = DESKTOP_PETS[0]!;
    expect(desktopPetChoiceOf(pet)).toBe(pet);
    expect(desktopPetChoiceOf({ ...pet, cellWidth: 193 })).toBeUndefined();
    expect(desktopPetChoiceOf({ ...pet, schemaVersion: 1 })).toBeUndefined();
  });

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
