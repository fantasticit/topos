import { describe, expect, it } from 'vitest';

import {
  nextPetClickReaction,
  PET_AMBIENT_ACTIONS,
  PET_CLIPS,
  petClipCrossfades,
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

  it('只在同姿态族之间交叉淡入', () => {
    expect(petClipCrossfades('idle', 'wave')).toBe(true);
    expect(petClipCrossfades('working', 'review')).toBe(true);
    expect(petClipCrossfades('idle', 'run-left')).toBe(false);
    expect(petClipCrossfades('jump', 'idle')).toBe(false);
    expect(petClipCrossfades('idle', 'idle')).toBe(false);
    expect(petClipCrossfades(null, 'idle')).toBe(false);
  });

  it('跑步片段倍速播放，其余原速', () => {
    expect(PET_CLIPS['run-left'].playbackRate).toBeGreaterThan(1);
    expect(PET_CLIPS['run-right'].playbackRate).toBeGreaterThan(1);
    expect(PET_CLIPS.idle.playbackRate).toBe(1);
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
  it('按待机 55 / 漫游 20 / 小动作 25 的边界分档', () => {
    expect(rollPetAmbient(0)).toBe('idle');
    expect(rollPetAmbient(0.549)).toBe('idle');
    expect(rollPetAmbient(0.55)).toBe('move');
    expect(rollPetAmbient(0.749)).toBe('move');
    expect(rollPetAmbient(0.75)).toBe('action');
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

  it('点击回应在挥手与跳跃之间轮换', () => {
    expect(nextPetClickReaction(null)).toBe('wave');
    expect(nextPetClickReaction('wave')).toBe('jump');
    expect(nextPetClickReaction('jump')).toBe('wave');
  });

  it('跳跃顶点取片段中点', () => {
    expect(petJumpApexFrame(45)).toBe(21);
    expect(petJumpApexFrame(1)).toBe(0);
  });
});
