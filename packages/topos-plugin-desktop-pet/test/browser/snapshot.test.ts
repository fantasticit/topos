import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DESKTOP_PET,
  DESKTOP_PET_STANDALONE_CHANNEL,
  DESKTOP_PET_STANDALONE_STORAGE_KEY,
  DESKTOP_PET_VISIBILITY_REQUEST_EVENT,
  desktopPetSnapshotOf,
  petPhaseLabelOf,
  petPhaseOf,
  petTaskVisualStateOf,
} from '@/browser.js';

describe('桌面宠物快照与任务视觉投影', () => {
  it('由 owner 唯一定义旧独立窗口运输字节', () => {
    expect({
      channel: DESKTOP_PET_STANDALONE_CHANNEL,
      storage: DESKTOP_PET_STANDALONE_STORAGE_KEY,
      visibilityRequest: DESKTOP_PET_VISIBILITY_REQUEST_EVENT,
    }).toEqual({
      channel: 'topos.desktop-pet',
      storage: 'topos.desktop-pet.snapshot',
      visibilityRequest: 'desktop-pet-visibility-request',
    });
  });

  it('由 owner 解码完整跨窗口快照，未知阶段只降级该字段', () => {
    const snapshot = {
      visible: true,
      selectedPetId: 'mai-senpai',
      petScale: 2,
      phase: 'running',
      pet: DEFAULT_DESKTOP_PET,
    } as const;

    expect(desktopPetSnapshotOf(snapshot)).toBe(snapshot);
    expect(desktopPetSnapshotOf({ ...snapshot, phase: 'foreign' })).toEqual({
      ...snapshot,
      phase: undefined,
    });
    expect(desktopPetSnapshotOf({ ...snapshot, pet: { id: 'broken' } })).toBeUndefined();
  });

  it('由 owner 唯一裁决合法阶段、视觉状态与既有读屏文字', () => {
    const phases = ['idle', 'queued', 'running', 'needs-input', 'error', 'foreign'] as const;

    expect(phases.map(petPhaseOf)).toEqual([
      'idle',
      'queued',
      'running',
      'needs-input',
      'error',
      undefined,
    ]);
    expect(phases.map((phase) => petTaskVisualStateOf(petPhaseOf(phase)))).toEqual([
      'idle',
      'working',
      'working',
      'attention',
      'error',
      'idle',
    ]);
    expect(phases.map((phase) => petPhaseLabelOf(petPhaseOf(phase)))).toEqual([
      '随时待命',
      '任务正在排队',
      '正在处理任务',
      '正在等您确认',
      '任务遇到问题',
      '随时待命',
    ]);
  });
});
