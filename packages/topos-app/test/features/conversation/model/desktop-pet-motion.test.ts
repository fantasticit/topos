import { describe, expect, it } from 'vitest';

import {
  desktopPetMotionPlan,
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
});
