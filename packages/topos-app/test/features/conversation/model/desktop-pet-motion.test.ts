import { describe, expect, it } from 'vitest';

import {
  desktopPetMotionPlan,
  desktopPetRowFrameCount,
  desktopPetSpriteRow,
  type DesktopPetMotionPlan,
} from '@/features/conversation/model/desktop-pet-motion.js';
import type { DesktopPetVisualState } from '@/features/conversation/model/desktop-pet-state.js';

const EXPECTED_V2_MOTIONS: Readonly<
  Record<DesktopPetVisualState, Pick<DesktopPetMotionPlan, 'spriteRow' | 'frameDuration' | 'loop'>>
> = {
  idle: { spriteRow: 0, frameDuration: 0, loop: false },
  working: { spriteRow: 7, frameDuration: 380, loop: true },
  attention: { spriteRow: 6, frameDuration: 460, loop: true },
  error: { spriteRow: 5, frameDuration: 400, loop: true },
  sitting: { spriteRow: 0, frameDuration: 0, loop: false },
  sleeping: { spriteRow: 0, frameDuration: 0, loop: false },
  curious: { spriteRow: 8, frameDuration: 480, loop: true },
  'ear-rub': { spriteRow: 8, frameDuration: 380, loop: false },
  'head-pat': { spriteRow: 8, frameDuration: 380, loop: false },
  'face-poke': { spriteRow: 8, frameDuration: 380, loop: false },
  'hand-five': { spriteRow: 3, frameDuration: 380, loop: false },
  'tail-chase': { spriteRow: 2, frameDuration: 380, loop: false },
  'belly-bounce': { spriteRow: 4, frameDuration: 380, loop: false },
  dash: { spriteRow: 1, frameDuration: 380, loop: false },
  'foot-tickle': { spriteRow: 4, frameDuration: 380, loop: false },
};

describe('桌宠原生帧动作计划', () => {
  it('为每个状态选择宠物自身图集动作，并放慢瞬态动作', () => {
    for (const [visual, expected] of Object.entries(EXPECTED_V2_MOTIONS)) {
      expect(desktopPetMotionPlan(visual as DesktopPetVisualState, 8)).toMatchObject(expected);
    }
  });

  it('空闲、坐下与睡眠停在待机首帧，不需要帧计时器', () => {
    for (const visual of ['idle', 'sitting', 'sleeping'] as const) {
      expect(desktopPetMotionPlan(visual, 8)).toEqual({
        spriteRow: 0,
        frameCount: 1,
        frameDuration: 0,
        duration: null,
        loop: false,
      });
    }
  });

  it('按动作行的有效帧数计算完整播放时长，不进入透明尾格', () => {
    expect(desktopPetMotionPlan('hand-five', 8)).toEqual({
      spriteRow: 3,
      frameCount: 4,
      frameDuration: 380,
      duration: 1_520,
      loop: false,
    });
    expect(desktopPetMotionPlan('head-pat', 8)).toEqual({
      spriteRow: 8,
      frameCount: 6,
      frameDuration: 380,
      duration: 2_280,
      loop: false,
    });
  });

  it('补帧条带就绪时，循环行播放全部 3n 帧、单帧时长取三分之一', () => {
    expect(desktopPetMotionPlan('working', 8, 3)).toEqual({
      spriteRow: 7,
      frameCount: 18,
      frameDuration: 127,
      duration: null,
      loop: true,
    });
    expect(desktopPetMotionPlan('curious', 8, 3)).toMatchObject({
      frameCount: 18,
      frameDuration: 160,
    });
  });

  it('补帧后的互动动作播到最后一个原帧为止，共 3n−2 帧', () => {
    expect(desktopPetMotionPlan('hand-five', 8, 3)).toEqual({
      spriteRow: 3,
      frameCount: 10,
      frameDuration: 127,
      duration: 1_270,
      loop: false,
    });
  });

  it('补帧不改变静止状态', () => {
    expect(desktopPetMotionPlan('idle', 8, 3)).toEqual(desktopPetMotionPlan('idle', 8));
  });

  it('动作行与每行有效帧数可单独取得，供按行加载补帧条带', () => {
    expect(desktopPetSpriteRow('working')).toBe(7);
    expect(desktopPetSpriteRow('dash')).toBe(1);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(desktopPetRowFrameCount)).toEqual([
      6, 8, 8, 4, 5, 8, 6, 6, 6,
    ]);
  });
});
