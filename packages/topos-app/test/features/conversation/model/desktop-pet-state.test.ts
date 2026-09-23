import { describe, expect, it } from 'vitest';

import {
  initialDesktopPetState,
  reduceDesktopPetState,
  stableDesktopPetState,
} from '@/features/conversation/model/desktop-pet-state.js';

describe('桌面宠物状态', () => {
  it.each([
    [undefined, 'idle'],
    ['idle', 'idle'],
    ['queued', 'working'],
    ['running', 'working'],
    ['needs-input', 'attention'],
    ['error', 'error'],
  ] as const)('把会话阶段 %s 映射为 %s', (phase, expected) => {
    expect(stableDesktopPetState(phase)).toBe(expected);
  });

  it('工作结束后坐下并保持坐姿', () => {
    const working = initialDesktopPetState('running');
    const sitting = reduceDesktopPetState(working, { type: 'phase-changed', phase: 'idle' });

    expect(sitting).toEqual({ stable: 'sitting', visual: 'sitting', hovering: false });
    expect(reduceDesktopPetState(sitting, { type: 'motion-finished' })).toEqual({
      stable: 'sitting',
      visual: 'sitting',
      hovering: false,
    });
  });

  it('悬停可抚摸，点击可触动，离开后恢复当前稳定状态', () => {
    const attention = initialDesktopPetState('needs-input');
    const petted = reduceDesktopPetState(attention, { type: 'hover-started' });
    const touched = reduceDesktopPetState(petted, { type: 'touched' });

    expect(petted).toEqual({ stable: 'attention', visual: 'petted', hovering: true });
    expect(touched).toEqual({ stable: 'attention', visual: 'touched', hovering: true });
    expect(reduceDesktopPetState(touched, { type: 'motion-finished' })).toEqual({
      stable: 'attention',
      visual: 'curious',
      hovering: true,
    });
    expect(reduceDesktopPetState(touched, { type: 'hover-ended' })).toEqual({
      stable: 'attention',
      visual: 'attention',
      hovering: false,
    });
  });

  it('异常状态不会被工作完成的庆祝误覆盖', () => {
    const working = initialDesktopPetState('running');

    expect(reduceDesktopPetState(working, { type: 'phase-changed', phase: 'error' })).toEqual({
      stable: 'error',
      visual: 'error',
      hovering: false,
    });
  });
});
