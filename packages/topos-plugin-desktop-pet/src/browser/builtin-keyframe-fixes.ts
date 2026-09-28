/*
 * 内置桌宠关键帧修正表。由 `tools/audit-pet-keyframes.mjs` 生成，勿手改；素材更新后重跑该脚本。
 * - fakeJump：跳跃行脚底不离地、人物被放大（运行时改用程序化跳跃）
 * - drop：镜头推近、人物面积超过待机 1.18 倍的关键帧（运行时从播放序列剔除）
 */
import type { PetKeyframeFixes } from './choreography.js';

export const BUILTIN_KEYFRAME_FIXES: Readonly<Record<string, PetKeyframeFixes>> = {
  'astral-weaver': {
    fakeJump: false,
    drop: {},
  },
  'azure-muse': {
    fakeJump: false,
    drop: {},
  },
  'blush-lady': {
    fakeJump: false,
    drop: {},
  },
  'crimson-fox-agent': {
    fakeJump: true,
    drop: {
      failed: [3],
    },
  },
  'crimson-hostess': {
    fakeJump: true,
    drop: {
      failed: [3],
    },
  },
  'crimson-reverie': {
    fakeJump: false,
    drop: {},
  },
  'cyber-succubus': {
    fakeJump: true,
    drop: {
      failed: [4, 5],
    },
  },
  'demon-manager': {
    fakeJump: true,
    drop: {},
  },
  'lazy-landlady': {
    fakeJump: true,
    drop: {},
  },
  'mai-senpai': {
    fakeJump: true,
    drop: {
      failed: [2, 3, 4, 5],
    },
  },
  'midnight-diva': {
    fakeJump: true,
    drop: {},
  },
  'neon-agent': {
    fakeJump: true,
    drop: {},
  },
  'neon-rose': {
    fakeJump: false,
    drop: {},
  },
  'nocturne-catgirl': {
    fakeJump: false,
    drop: {},
  },
  'obsidian-bunny': {
    fakeJump: true,
    drop: {
      failed: [2, 3, 4, 5],
    },
  },
  'obsidian-secretary': {
    fakeJump: true,
    drop: {},
  },
  'rain-detective': {
    fakeJump: true,
    drop: {},
  },
  'rose-maid': {
    fakeJump: false,
    drop: {},
  },
  'starship-medic': {
    fakeJump: true,
    drop: {},
  },
  'urban-witch': {
    fakeJump: true,
    drop: {
      failed: [3, 4],
    },
  },
};
