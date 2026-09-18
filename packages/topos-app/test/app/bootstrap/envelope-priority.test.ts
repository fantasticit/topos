/**
 * **流式帧是非紧急更新，用户的按键排在它前面。**
 *
 * 模型输出时每秒几十帧，每一帧都让整棵树重渲。它们与用户在输入框里的按键同属默认
 * 优先级的话，重渲就挡在按键前面——边看输出边打字时字会一顿一顿地出来。帧放进
 * transition，React 可以先处理按键、再接着画输出；其余信封（状态、错误、队列、会话
 * 清单）仍然同步落地，它们决定按钮能不能按、要不要弹确认。
 */
import { describe, expect, it, vi } from 'vitest';

const transitions = vi.hoisted(() => ({ count: 0 }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    startTransition: (callback: () => void) => {
      transitions.count += 1;
      actual.startTransition(callback);
    },
  };
});

const { dispatchEnvelope, isBackgroundEnvelope } =
  await import('@/app/bootstrap/envelope-priority.js');

const FRAME = { type: 'frame', sessionId: 's1', frame: {} } as never;
const FRAMES = { type: 'frames', sessionId: 's1', frames: [] } as never;
const STATUS = { type: 'status', sessionId: 's1', phase: 'running' } as never;

describe('哪些信封是非紧急的', () => {
  it('帧与整批帧是', () => {
    expect(isBackgroundEnvelope(FRAME)).toBe(true);
    expect(isBackgroundEnvelope(FRAMES)).toBe(true);
  });

  it('状态这类决定界面能不能操作的不是', () => {
    expect(isBackgroundEnvelope(STATUS)).toBe(false);
  });
});

describe('派发', () => {
  it('帧走 transition，状态同步派发；两者都不丢', () => {
    const dispatch = vi.fn();
    transitions.count = 0;
    dispatchEnvelope(FRAME, dispatch);
    dispatchEnvelope(STATUS, dispatch);
    expect(transitions.count).toBe(1);
    expect(dispatch.mock.calls.map(([action]) => action.envelope.type)).toEqual([
      'frame',
      'status',
    ]);
  });
});
