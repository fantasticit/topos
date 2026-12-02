import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';
import { windowEdits } from '@/shared/ui/window-edit-state.js';

it('编辑承载在 DOM 提交时上报最后输入，发送清空后恢复空闲', () => {
  const { rerender, unmount } = renderHook(({ text, writes }) => useWindowDraft(text, writes), {
    initialProps: { text: '', writes: 0 },
  });
  expect(windowEdits.read().dirty).toBe(false);
  act(() => rerender({ text: '尚未发送的内容', writes: 1 }));
  expect(windowEdits.read()).toMatchObject({ dirty: true, pendingWrites: 1 });
  const revision = windowEdits.read().revision;
  act(() => rerender({ text: '最后一次输入尚未发送', writes: 1 }));
  expect(windowEdits.read().revision).toBeGreaterThan(revision);
  act(() => rerender({ text: '', writes: 0 }));
  expect(windowEdits.read()).toMatchObject({ dirty: false, pendingWrites: 0 });
  unmount();
});
