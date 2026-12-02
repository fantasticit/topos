import { afterEach, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import {
  MessageEditingProvider,
  useMessageEditing,
} from '@/features/conversation/ui/transcript/HistoryEditor.js';
afterEach(cleanup);
it('切换作用域只清编辑状态，旧作用域回调不能污染新任务', () => {
  let port: ReturnType<typeof useMessageEditing>;
  function Consumer() {
    port = useMessageEditing();
    return <span />;
  }
  const surface = (scopeKey: string) => (
    <MessageEditingProvider scopeKey={scopeKey}>
      <Consumer />
    </MessageEditingProvider>
  );
  const view = render(surface('connection-1/w/a'));
  const node = view.container.firstChild;
  act(() => port.setEditing({ rowId: 'message-1', text: '原始内容' }));
  expect(port!.editing?.rowId).toBe('message-1');
  const oldSet = port!.setEditing;
  view.rerender(surface('connection-1/w/b'));
  expect(view.container.firstChild).toBe(node);
  expect(port!.editing).toBeUndefined();
  act(() => oldSet({ rowId: 'stale', text: '过期内容' }));
  expect(port!.editing).toBeUndefined();
  view.rerender(surface('connection-1/w/a'));
  act(() => oldSet({ rowId: 'stale-again', text: '过期内容' }));
  expect(port!.editing).toBeUndefined();
  act(() => port.setEditing({ rowId: 'message-2', text: '当前内容' }));
  view.rerender(surface('connection-2/w/b'));
  expect(port!.editing).toBeUndefined();
  expect(port!.pending).toBeUndefined();
});
