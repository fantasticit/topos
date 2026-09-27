import { describe, expect, it } from 'vitest';

import {
  desktopPetInteractionAt,
  initialDesktopPetState,
  nextDesktopPetBodyInteraction,
  reduceDesktopPetState,
  stableDesktopPetState,
} from '@/features/conversation/model/desktop-pet-state.js';

describe('桌面宠物状态', () => {
  it('把左右拖动与本体点击映射为互不相同的动作', () => {
    expect(
      reduceDesktopPetState(initialDesktopPetState('idle'), {
        type: 'interacted',
        interaction: 'run-left',
        hovering: true,
      }).visual,
    ).toBe('run-left');
    expect(
      reduceDesktopPetState(initialDesktopPetState('idle'), {
        type: 'interacted',
        interaction: 'run-right',
        hovering: true,
      }).visual,
    ).toBe('run-right');
    expect(nextDesktopPetBodyInteraction(null)).toBe('hand-five');
    expect(nextDesktopPetBodyInteraction('hand-five')).toBe('belly-bounce');
    expect(nextDesktopPetBodyInteraction('belly-bounce')).toBe('hand-five');
  });

  it.each([
    [0.16, 0.16, 'run-left'],
    [0.32, 0.88, 'run-left'],
    [0.5, 0.56, 'face-poke'],
    [0.68, 0.3, 'run-right'],
    [0.86, 0.88, 'run-right'],
  ] as const)('把左右点击和中心点击 (%s, %s) 映射为 %s', (x, y, expected) => {
    expect(desktopPetInteractionAt(x, y)).toBe(expected);
  });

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

  it('完成后坐稳会进入睡眠，新的运行阶段会立即唤醒', () => {
    const sitting = reduceDesktopPetState(initialDesktopPetState('running'), {
      type: 'phase-changed',
      phase: 'idle',
    });
    const sleeping = reduceDesktopPetState(sitting, { type: 'settled' });

    expect(sleeping).toEqual({ stable: 'sleeping', visual: 'sleeping', hovering: false });
    expect(reduceDesktopPetState(sleeping, { type: 'phase-changed', phase: 'running' })).toEqual({
      stable: 'working',
      visual: 'working',
      hovering: false,
    });
  });

  it('分区互动结束后保持关注，离开后恢复当前稳定状态', () => {
    const attention = initialDesktopPetState('needs-input');
    const petted = reduceDesktopPetState(attention, {
      type: 'interacted',
      interaction: 'head-pat',
      hovering: true,
    });
    const touched = reduceDesktopPetState(petted, {
      type: 'interacted',
      interaction: 'face-poke',
      hovering: true,
    });

    expect(petted).toEqual({ stable: 'attention', visual: 'head-pat', hovering: true });
    expect(touched).toEqual({ stable: 'attention', visual: 'face-poke', hovering: true });
    expect(reduceDesktopPetState(touched, { type: 'motion-finished' })).toEqual({
      stable: 'attention',
      visual: 'curious',
      hovering: true,
    });
    const leaving = reduceDesktopPetState(touched, { type: 'hover-ended' });
    expect(leaving).toEqual({
      stable: 'attention',
      visual: 'face-poke',
      hovering: false,
    });
    expect(reduceDesktopPetState(leaving, { type: 'hover-started' })).toEqual({
      stable: 'attention',
      visual: 'face-poke',
      hovering: true,
    });
    expect(reduceDesktopPetState(leaving, { type: 'motion-finished' })).toEqual({
      stable: 'attention',
      visual: 'attention',
      hovering: false,
    });
  });

  it('阶段变化只更新稳定状态，不会中断正在播放的互动', () => {
    const interacting = reduceDesktopPetState(initialDesktopPetState('idle'), {
      type: 'interacted',
      interaction: 'hand-five',
      hovering: true,
    });

    expect(reduceDesktopPetState(interacting, { type: 'phase-changed', phase: 'running' })).toEqual(
      {
        stable: 'working',
        visual: 'hand-five',
        hovering: true,
      },
    );
  });

  it('悬停只进入一次关注态，移动鼠标不会切换分区动作', () => {
    const idle = initialDesktopPetState('idle');
    const hovering = reduceDesktopPetState(idle, { type: 'hover-started' });

    expect(hovering).toEqual({ stable: 'idle', visual: 'curious', hovering: true });
    expect(reduceDesktopPetState(hovering, { type: 'hover-started' })).toBe(hovering);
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
