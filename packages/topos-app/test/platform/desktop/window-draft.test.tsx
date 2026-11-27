import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useWindowDraft } from '@/platform/desktop/use-window-draft.js';
import { windowEdits } from '@/platform/desktop/window-edit-state.js';

it('编辑承载在 DOM 提交时上报最后输入，发送清空后恢复空闲', () => {
  const { rerender, unmount } = renderHook(({ text, writes }) => useWindowDraft(text, writes), {
    initialProps: { text: '', writes: 0 },
  });
  expect(windowEdits.read().dirty).toBe(false);
  act(() => rerender({ text: '尚未发送的内容', writes: 1 }));
  expect(windowEdits.read()).toMatchObject({ dirty: true, pendingWrites: 1 });
  act(() => rerender({ text: '', writes: 0 }));
  expect(windowEdits.read()).toMatchObject({ dirty: false, pendingWrites: 0 });
  unmount();
});
