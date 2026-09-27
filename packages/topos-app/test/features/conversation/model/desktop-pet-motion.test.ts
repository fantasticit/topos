import { describe, expect, it } from 'vitest';

import {
  DESKTOP_PET_KEY_POSE_FRAME_DURATION,
  desktopPetFrameSequenceActive,
  desktopPetFrameSequence,
  desktopPetMotionPlan,
  desktopPetRowFrameCount,
  desktopPetStageMotionDelay,
  desktopPetSpriteRow,
  type DesktopPetMotionPlan,
} from '@/features/conversation/model/desktop-pet-motion.js';
import type { DesktopPetVisualState } from '@/features/conversation/model/desktop-pet-state.js';
import type { DesktopPetMotionProfile } from '@/shared/lib/desktop-pet-motion.js';

const CONTENT_FPS = [8, 8, 8, 8, 8, 8, 8, 8, 8] as const;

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
    interpolate: false,
    blockedBlendFrames: [],
  })),
};

const EXPECTED_V2_MOTIONS: Readonly<
  Record<DesktopPetVisualState, Pick<DesktopPetMotionPlan, 'spriteRow' | 'frameDuration' | 'loop'>>
> = {
  idle: { spriteRow: 0, frameDuration: 0, loop: false },
  working: { spriteRow: 7, frameDuration: 0, loop: false },
  attention: { spriteRow: 8, frameDuration: 0, loop: false },
  error: { spriteRow: 5, frameDuration: 0, loop: false },
  sitting: { spriteRow: 0, frameDuration: 0, loop: false },
  sleeping: { spriteRow: 0, frameDuration: 0, loop: false },
  curious: { spriteRow: 8, frameDuration: 0, loop: false },
  'ear-rub': { spriteRow: 8, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'head-pat': { spriteRow: 8, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'face-poke': { spriteRow: 8, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'hand-five': { spriteRow: 3, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'tail-chase': { spriteRow: 2, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'belly-bounce': { spriteRow: 4, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  dash: { spriteRow: 1, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'foot-tickle': { spriteRow: 4, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'run-left': { spriteRow: 2, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
  'run-right': { spriteRow: 1, frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION, loop: false },
};

describe('桌宠原生帧动作计划', () => {
  it.each([
    ['run-right', 1],
    ['run-left', 2],
    ['hand-five', 3],
    ['belly-bounce', 4],
    ['curious', 8],
  ] as const)('把指针互动 %s 映射为独立动作行 %s', (visual, row) => {
    expect(desktopPetSpriteRow(visual)).toBe(row);
  });

  it('把任务运行、排队和待确认阶段映射到行走、等待和审阅动作', () => {
    expect(desktopPetSpriteRow('working', 'running')).toBe(1);
    expect(desktopPetSpriteRow('working', 'queued')).toBe(6);
    expect(desktopPetSpriteRow('attention', 'needs-input')).toBe(8);
  });

  it('只为实际有逐帧素材的状态启用帧计时器', () => {
    expect(desktopPetFrameSequenceActive(false, false, true, 'ear-rub')).toBe(false);
    expect(desktopPetFrameSequenceActive(false, true, false, 'belly-bounce')).toBe(true);
    expect(desktopPetFrameSequenceActive(true, false, false, 'face-poke')).toBe(true);
  });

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
        sequence: [0],
      });
    }
  });

  it('按动作行的有效帧数计算完整播放时长，不进入透明尾格', () => {
    expect(desktopPetMotionPlan('hand-five', 8)).toEqual({
      spriteRow: 3,
      frameCount: 6,
      frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION,
      duration: 6 * DESKTOP_PET_KEY_POSE_FRAME_DURATION,
      loop: false,
      sequence: [0, 1, 2, 3, 2, 1],
    });
    expect(desktopPetMotionPlan('head-pat', 8)).toEqual({
      spriteRow: 8,
      frameCount: 10,
      frameDuration: DESKTOP_PET_KEY_POSE_FRAME_DURATION,
      duration: 10 * DESKTOP_PET_KEY_POSE_FRAME_DURATION,
      loop: false,
      sequence: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1],
    });
  });

  it('方向步态保持正向，其他动作首尾不重复地往返', () => {
    expect(desktopPetFrameSequence(1)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(desktopPetFrameSequence(2)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(desktopPetFrameSequence(3)).toEqual([0, 1, 2, 3, 2, 1]);
    expect(desktopPetFrameSequence(4)).toEqual([0, 1, 2, 3, 4, 3, 2, 1]);
  });

  it('稳定阶段只在调度器点亮时播放一次完整动作，随后回到该阶段静帧', () => {
    expect(desktopPetMotionPlan('working', 8, motion, true, false, 'running')).toEqual({
      spriteRow: 1,
      frameCount: 22,
      frameDuration: 500,
      duration: 11_000,
      loop: false,
      sequence: Array.from({ length: 22 }, (_value, index) => index),
    });
    expect(desktopPetMotionPlan('working', 8, motion, false, false, 'running')).toEqual({
      spriteRow: 1,
      frameCount: 1,
      frameDuration: 0,
      duration: null,
      loop: false,
      sequence: [0],
    });
    expect(desktopPetMotionPlan('working', 8, motion, true, false, 'queued')).toMatchObject({
      spriteRow: 6,
    });
    expect(desktopPetMotionPlan('attention', 8, motion, true, false, 'needs-input')).toMatchObject({
      spriteRow: 8,
    });
  });

  it('Topos 动作清单为一次性动作声明独立播放帧数', () => {
    expect(desktopPetMotionPlan('hand-five', 8, motion)).toEqual({
      spriteRow: 3,
      frameCount: 10,
      frameDuration: 500,
      duration: 5_000,
      loop: false,
      sequence: Array.from({ length: 10 }, (_value, index) => index),
    });
  });

  it('只有用户持续拖动时才循环完整方向步态，松手后的计划仍为一次性', () => {
    expect(desktopPetMotionPlan('run-right', 8, motion, false, true)).toEqual({
      spriteRow: 1,
      frameCount: 24,
      frameDuration: 500,
      duration: null,
      loop: true,
      sequence: Array.from({ length: 24 }, (_value, index) => index),
    });
    expect(desktopPetMotionPlan('run-right', 8, motion)).toEqual({
      spriteRow: 1,
      frameCount: 22,
      frameDuration: 500,
      duration: 11_000,
      loop: false,
      sequence: Array.from({ length: 22 }, (_value, index) => index),
    });
  });

  it('Topos 原生待机只在稀疏调度时播放一次，默认保持静止', () => {
    expect(desktopPetMotionPlan('idle', 8, motion, true)).toEqual({
      spriteRow: 0,
      frameCount: 16,
      frameDuration: 500,
      duration: 8_000,
      loop: false,
      sequence: Array.from({ length: 16 }, (_value, index) => index),
    });
    for (const visual of ['idle', 'sitting', 'sleeping'] as const) {
      expect(desktopPetMotionPlan(visual, 8, motion)).toEqual(desktopPetMotionPlan(visual, 8));
    }
  });

  it('阶段动作使用有界稀疏间隔，坐下与睡眠不再自行启动', () => {
    expect(desktopPetStageMotionDelay('idle', 0)).toBe(18_000);
    expect(desktopPetStageMotionDelay('idle', 1)).toBe(30_000);
    expect(desktopPetStageMotionDelay('working', 0.5)).toBe(9_000);
    expect(desktopPetStageMotionDelay('attention', 0.5)).toBe(11_000);
    expect(desktopPetStageMotionDelay('error', 0.5)).toBe(13_000);
    expect(desktopPetStageMotionDelay('sitting', 0.5)).toBeNull();
    expect(desktopPetStageMotionDelay('sleeping', 0.5)).toBeNull();
  });

  it('动作行与每行有效帧数可单独取得，供按行加载补帧条带', () => {
    expect(desktopPetSpriteRow('working')).toBe(7);
    expect(desktopPetSpriteRow('dash')).toBe(1);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(desktopPetRowFrameCount)).toEqual([
      6, 8, 8, 4, 5, 8, 6, 6, 6,
    ]);
  });
});
