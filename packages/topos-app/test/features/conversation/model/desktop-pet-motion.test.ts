import { describe, expect, it } from 'vitest';

import {
  desktopPetMotionPlan,
  desktopPetRowFrameCount,
  desktopPetSpriteRow,
  type DesktopPetMotionPlan,
} from '@/features/conversation/model/desktop-pet-motion.js';
import type { DesktopPetVisualState } from '@/features/conversation/model/desktop-pet-state.js';
import type { DesktopPetMotionProfile } from '@/shared/lib/desktop-pet-motion.js';

const CONTENT_FPS = [10, 15, 15, 12, 15, 10, 10, 12, 12] as const;

const motion: DesktopPetMotionProfile = {
  schemaVersion: 1,
  renderer: 'topos-webgl-v1',
  cellWidth: 192,
  cellHeight: 208,
  pixelRatio: 1,
  actions: Array.from({ length: 9 }, (_, row) => ({
    id:
      ['idle', 'run-right', 'run-left', 'wave', 'jump', 'failed', 'waiting', 'working', 'review'][
        row
      ] ?? 'idle',
    row,
    strip: `/row-${String(row)}.webp`,
    keyFrameCount: desktopPetRowFrameCount(row),
    textureFrameCount: desktopPetRowFrameCount(row) * 3,
    loopFrameCount: desktopPetRowFrameCount(row) * 3,
    onceFrameCount: (desktopPetRowFrameCount(row) - 1) * 3 + 1,
    fps: CONTENT_FPS[row] ?? 12,
    interpolate: true,
    blockedBlendFrames: [],
  })),
};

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

  it('Topos 动作清单直接决定循环动作的内容帧率', () => {
    expect(desktopPetMotionPlan('working', 8, motion)).toEqual({
      spriteRow: 7,
      frameCount: 18,
      frameDuration: 83,
      duration: null,
      loop: true,
    });
    expect(desktopPetMotionPlan('curious', 8, motion)).toMatchObject({
      frameCount: 18,
      frameDuration: 83,
    });
  });

  it('Topos 动作清单为一次性动作声明独立播放帧数', () => {
    expect(desktopPetMotionPlan('hand-five', 8, motion)).toEqual({
      spriteRow: 3,
      frameCount: 10,
      frameDuration: 83,
      duration: 830,
      loop: false,
    });
  });

  it('Topos 原生待机按动作清单持续播放，坐下与睡眠仍保持静止', () => {
    expect(desktopPetMotionPlan('idle', 8, motion)).toEqual({
      spriteRow: 0,
      frameCount: 18,
      frameDuration: 100,
      duration: null,
      loop: true,
    });
    for (const visual of ['sitting', 'sleeping'] as const) {
      expect(desktopPetMotionPlan(visual, 8, motion)).toEqual(desktopPetMotionPlan(visual, 8));
    }
  });

  it('动作行与每行有效帧数可单独取得，供按行加载补帧条带', () => {
    expect(desktopPetSpriteRow('working')).toBe(7);
    expect(desktopPetSpriteRow('dash')).toBe(1);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(desktopPetRowFrameCount)).toEqual([
      6, 8, 8, 4, 5, 8, 6, 6, 6,
    ]);
  });
});
