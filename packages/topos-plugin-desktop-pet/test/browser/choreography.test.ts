import { describe, expect, it } from 'vitest';

import {
  petStrokeClip,
  petTouchRegion,
  PET_CLICK_REACTIONS,
  PET_AMBIENT_ACTIONS,
  PET_CLIPS,
  petKeyframeSequence,
  petJumpApexFrame,
  petPhaseFinaleClip,
  petStatusClip,
  pickWeightedClip,
  rollPetAmbient,
} from '@/browser/choreography.js';
import { DESKTOP_PET_ACTION_IDS } from '@/browser/motion.js';

describe('片段表', () => {
  it('九个动作行一一对应，行号与协议顺序一致', () => {
    DESKTOP_PET_ACTION_IDS.forEach((id, row) => expect(PET_CLIPS[id].row).toBe(row));
  });

  it('跑步与跳跃只正放，其余正放再倒放回到起始站姿', () => {
    expect(PET_CLIPS['run-left'].pingPong).toBe(false);
    expect(PET_CLIPS.jump.pingPong).toBe(false);
    expect(PET_CLIPS.wave.pingPong).toBe(true);
    expect(PET_CLIPS['run-right'].fps).toBeGreaterThan(PET_CLIPS.idle.fps);
  });

  it('一次片段回到首帧结束，循环片段不重复首尾帧', () => {
    expect(petKeyframeSequence(4, true, false)).toEqual([0, 1, 2, 3, 2, 1, 0]);
    expect(petKeyframeSequence(4, true, true)).toEqual([0, 1, 2, 3, 2, 1]);
    expect(petKeyframeSequence(8, false, true)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(petKeyframeSequence(1, true, false)).toEqual([0]);
  });

  it('剔除坏帧后再排顺序，全被剔除时至少保留首帧', () => {
    expect(petKeyframeSequence(8, true, false, [2, 3, 4, 5])).toEqual([0, 1, 6, 7, 6, 1, 0]);
    expect(petKeyframeSequence(2, false, false, [0, 1])).toEqual([0]);
  });
});

describe('任务状态', () => {
  it('进行中的阶段循环播放状态片段，出错只播一次，空闲交还动作链', () => {
    expect(petStatusClip('running')).toEqual({ clip: 'working', loop: true });
    expect(petStatusClip('queued')).toEqual({ clip: 'waiting', loop: true });
    expect(petStatusClip('needs-input')).toEqual({ clip: 'review', loop: true });
    expect(petStatusClip('error')).toEqual({ clip: 'failed', loop: false });
    expect(petStatusClip('idle')).toBeNull();
    expect(petStatusClip(undefined)).toBeNull();
  });

  it('只有从进行中回到空闲才播收尾片段', () => {
    expect(petPhaseFinaleClip('running', 'idle')).toBe('wave');
    expect(petPhaseFinaleClip('queued', undefined)).toBe('wave');
    expect(petPhaseFinaleClip('error', 'idle')).toBeNull();
    expect(petPhaseFinaleClip('running', 'error')).toBeNull();
    expect(petPhaseFinaleClip('idle', 'idle')).toBeNull();
  });
});

describe('动作链抽取', () => {
  it('按待机 40 / 跑步 25 / 小动作 35 的边界分档', () => {
    expect(rollPetAmbient(0)).toBe('idle');
    expect(rollPetAmbient(0.399)).toBe('idle');
    expect(rollPetAmbient(0.4)).toBe('move');
    expect(rollPetAmbient(0.649)).toBe('move');
    expect(rollPetAmbient(0.65)).toBe('action');
    expect(rollPetAmbient(0.999)).toBe('action');
  });

  it('按权重抽小动作，并避开刚播过的那一段', () => {
    expect(pickWeightedClip(PET_AMBIENT_ACTIONS, 0)).toBe('wave');
    expect(pickWeightedClip(PET_AMBIENT_ACTIONS, 0.49)).toBe('wave');
    expect(pickWeightedClip(PET_AMBIENT_ACTIONS, 0.5)).toBe('review');
    expect(pickWeightedClip(PET_AMBIENT_ACTIONS, 0.99)).toBe('jump');
    expect(pickWeightedClip(PET_AMBIENT_ACTIONS, 0, 'wave')).toBe('review');
  });

  it('候选全被排除时宁可重复也不返回空', () => {
    expect(pickWeightedClip([{ clip: 'wave', weight: 1 }], 0.3, 'wave')).toBe('wave');
  });

  it('按人物部位划分：头、身体、腿脚与左右两侧', () => {
    expect(petTouchRegion(0.5, 0.1)).toBe('head');
    expect(petTouchRegion(0.1, 0.1)).toBe('head');
    expect(petTouchRegion(0.5, 0.5)).toBe('body');
    expect(petTouchRegion(0.5, 0.9)).toBe('feet');
    expect(petTouchRegion(0.1, 0.5)).toBe('left');
    expect(petTouchRegion(0.9, 0.9)).toBe('right');
  });

  it('抚摸不同部位触发不同动作', () => {
    expect(new Set((['head', 'body', 'feet'] as const).map(petStrokeClip)).size).toBe(3);
    expect(petStrokeClip('left')).toBe(petStrokeClip('body'));
  });

  it('回应池不止两种动作，并避开刚播过的那段', () => {
    const picked = new Set(
      [0, 0.3, 0.5, 0.7, 0.95].map((roll) => pickWeightedClip(PET_CLICK_REACTIONS, roll)),
    );
    expect(picked.size).toBeGreaterThanOrEqual(3);
    expect(pickWeightedClip(PET_CLICK_REACTIONS, 0, 'wave')).not.toBe('wave');
  });

  it('跳跃顶点取片段中点', () => {
    expect(petJumpApexFrame(5)).toBe(2);
    expect(petJumpApexFrame(1)).toBe(0);
  });
});
