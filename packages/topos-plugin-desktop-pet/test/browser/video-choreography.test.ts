import { describe, expect, it } from 'vitest';

import {
  petVideoMoveProgress,
  petVideoStatusOf,
  pickPetVideoClip,
  planPetVideoMove,
  rollPetVideoAmbient,
} from '@/browser/video-choreography.js';

const WEIGHTS = { idle: 40, turn: 10, move: 10 };
const CATEGORIES = [
  { id: 'small', weight: 30, actions: ['stretch'] },
  { id: 'text', weight: 10, actions: ['sign'], noMirror: true },
];

describe('视频动作链抽取', () => {
  it('待机 / 转身 / 行走 / 分类按权重总和归一', () => {
    const all = { turn: true, move: true };
    expect(rollPetVideoAmbient(0, WEIGHTS, all, CATEGORIES, 'left')).toEqual({ kind: 'idle' });
    expect(rollPetVideoAmbient(0.41, WEIGHTS, all, CATEGORIES, 'left')).toEqual({ kind: 'turn' });
    expect(rollPetVideoAmbient(0.51, WEIGHTS, all, CATEGORIES, 'left')).toEqual({ kind: 'move' });
    expect(rollPetVideoAmbient(0.61, WEIGHTS, all, CATEGORIES, 'left')).toMatchObject({
      kind: 'action',
      category: { id: 'small' },
    });
    expect(rollPetVideoAmbient(0.95, WEIGHTS, all, CATEGORIES, 'left')).toMatchObject({
      category: { id: 'text' },
    });
  });

  it('朝右时跳过不能镜像的分类；没有转身或行走片段时不抽到它们', () => {
    const picks = [0.1, 0.45, 0.55, 0.9, 0.99].map((roll) =>
      rollPetVideoAmbient(roll, WEIGHTS, { turn: false, move: false }, CATEGORIES, 'right'),
    );
    expect(picks.some((one) => one.kind === 'turn' || one.kind === 'move')).toBe(false);
    expect(picks.some((one) => one.kind === 'action' && one.category.id === 'text')).toBe(false);
  });

  it('朝右且只剩不能镜像的分类时不抽分类动作，也不回退成原样播放', () => {
    const textOnly = [CATEGORIES[1] as (typeof CATEGORIES)[number]];
    const picks = [0, 0.3, 0.6, 0.9, 0.99].map((roll) =>
      rollPetVideoAmbient(roll, WEIGHTS, { turn: true, move: true }, textOnly, 'right'),
    );
    expect(picks.some((one) => one.kind === 'action')).toBe(false);
  });

  it('等概率抽片段并避开刚播过的，候选全被排除时宁可重复', () => {
    expect(pickPetVideoClip(['a', 'b', 'c'], 0, 'a')).toBe('b');
    expect(pickPetVideoClip(['a', 'b', 'c'], 0.99, 'a')).toBe('c');
    expect(pickPetVideoClip(['a'], 0.5, 'a')).toBe('a');
    expect(pickPetVideoClip([], 0.5)).toBeUndefined();
  });
});

describe('任务状态档', () => {
  it('排队、运行中、待确认循环播放，出错播一次，空闲交还动作链', () => {
    expect(petVideoStatusOf('queued')).toEqual({ slot: 'thinking', loop: true });
    expect(petVideoStatusOf('running')).toEqual({ slot: 'working', loop: true });
    expect(petVideoStatusOf('needs-input')).toEqual({ slot: 'waiting', loop: true });
    expect(petVideoStatusOf('error')).toEqual({ slot: 'error', loop: false });
    expect(petVideoStatusOf('idle')).toBeNull();
    expect(petVideoStatusOf(undefined)).toBeNull();
  });
});

describe('行走', () => {
  const move = { clip: 'walk', leadSec: 1.5, tailSec: 2, minDist: 120, maxDist: 320 };

  it('按宠物宽缩放距离，朝当前方向走，放不下就掉头，两边都不行返回空', () => {
    const plan = planPetVideoMove({
      x: 500,
      minX: 0,
      maxX: 1000,
      width: 231,
      facing: 'left',
      move,
      roll: 0,
    });
    expect(plan).toMatchObject({ fromX: 500, toX: 440, facing: 'left' });
    const turned = planPetVideoMove({
      x: 30,
      minX: 0,
      maxX: 1000,
      width: 462,
      facing: 'left',
      move,
      roll: 1,
    });
    expect(turned).toMatchObject({ toX: 350, facing: 'right' });
    expect(
      planPetVideoMove({ x: 50, minX: 0, maxX: 100, width: 462, facing: 'left', move, roll: 0 }),
    ).toBeNull();
  });

  it('首尾静止段原地，中段按播放时间匀速', () => {
    expect(petVideoMoveProgress(1, 10, 1.5, 2)).toBe(0);
    expect(petVideoMoveProgress(1.5 + 3.25, 10, 1.5, 2)).toBeCloseTo(0.5, 6);
    expect(petVideoMoveProgress(8.5, 10, 1.5, 2)).toBe(1);
  });
});
