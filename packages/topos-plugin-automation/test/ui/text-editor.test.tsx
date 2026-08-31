import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { MentionTextArea, TextEditorContext } from '@/ui/TextEditor.js';

afterEach(cleanup);

it('编辑器经通用控件端口挂载、更新并释放，不持有宿主组件', () => {
  const update = vi.fn();
  const dispose = vi.fn();
  const mount = vi.fn(() => ({ update, dispose }));
  const editor = { mount };
  const onChange = vi.fn();
  const view = render(
    <TextEditorContext.Provider value={editor}>
      <MentionTextArea text="first" label="输入" onChange={onChange} />
    </TextEditorContext.Provider>,
  );
  expect(mount).toHaveBeenCalledTimes(1);
  view.rerender(
    <TextEditorContext.Provider value={editor}>
      <MentionTextArea text="second" label="输入" onChange={onChange} />
    </TextEditorContext.Provider>,
  );
  expect(update).toHaveBeenLastCalledWith({ text: 'second', label: '输入', onChange });
  view.unmount();
  expect(dispose).toHaveBeenCalledTimes(1);
});
