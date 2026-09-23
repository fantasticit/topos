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

  it('工作结束时先庆祝，再回到待命', () => {
    const working = initialDesktopPetState('running');
    const celebrating = reduceDesktopPetState(working, { type: 'phase-changed', phase: 'idle' });

    expect(celebrating).toEqual({ stable: 'idle', visual: 'celebrate' });
    expect(reduceDesktopPetState(celebrating, { type: 'motion-finished' })).toEqual({
      stable: 'idle',
      visual: 'idle',
    });
  });

  it('用户点击时打招呼，动作结束后恢复当前稳定状态', () => {
    const attention = initialDesktopPetState('needs-input');
    const greeting = reduceDesktopPetState(attention, { type: 'interacted' });

    expect(greeting).toEqual({ stable: 'attention', visual: 'greet' });
    expect(reduceDesktopPetState(greeting, { type: 'motion-finished' })).toEqual({
      stable: 'attention',
      visual: 'attention',
    });
  });

  it('异常状态不会被工作完成的庆祝误覆盖', () => {
    const working = initialDesktopPetState('running');

    expect(reduceDesktopPetState(working, { type: 'phase-changed', phase: 'error' })).toEqual({
      stable: 'error',
      visual: 'error',
    });
  });
});
