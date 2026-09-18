import { act, renderHook } from '@testing-library/react';
import { useSessionThinking } from '@/app/composition/use-session-thinking.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readThinkingChoice, saveThinkingChoice } from '@/platform/browser/session-thinking.js';

beforeEach(() => sessionStorage.clear());

describe('会话思考选择', () => {
  it('按会话与模型隔离，返回原模型后恢复选择，刷新后仍可读取', () => {
    const { result, rerender, unmount } = renderHook(
      ({ session, model }) => useSessionThinking('w1', session, model),
      {
        initialProps: { session: 's1', model: 'a' },
      },
    );
    act(() => result.current.onChange('ultra'));
    rerender({ session: 's1', model: 'b' });
    expect(result.current.value).toBeUndefined();
    act(() => result.current.onChange('disabled'));
    rerender({ session: 's2', model: 'a' });
    expect(result.current.value).toBeUndefined();
    rerender({ session: 's1', model: 'a' });
    expect(result.current.value).toBe('ultra');
    unmount();
    expect(readThinkingChoice('w1', 's1', 'a')).toBe('ultra');
    expect(readThinkingChoice('w1', 's1', 'b')).toBe('disabled');
    expect(readThinkingChoice('w2', 's1', 'a')).toBeUndefined();
  });

  it('跟随模型默认会清除覆盖值', () => {
    saveThinkingChoice('w1', null, 'a', 'high');
    const { result } = renderHook(() => useSessionThinking('w1', null, 'a'));
    act(() => result.current.onChange(undefined));
    expect(result.current.value).toBeUndefined();
    expect(readThinkingChoice('w1', null, 'a')).toBeUndefined();
  });
});

it('同一个键，重渲时不再读存储——这一格挂在每帧都重渲的输入区上', () => {
  const read = vi.spyOn(Storage.prototype, 'getItem');
  const { rerender } = renderHook(() => useSessionThinking('w1', 's1', 'm1'));
  const after = read.mock.calls.length;
  rerender();
  rerender();
  expect(read.mock.calls.length).toBe(after);
  read.mockRestore();
});
