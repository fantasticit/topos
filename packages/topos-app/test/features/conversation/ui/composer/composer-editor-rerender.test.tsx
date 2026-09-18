/**
 * **父组件重渲，编辑器不重新配置一遍。**
 *
 * 输入框随根组件每帧重渲（模型流式输出时每秒几十帧）。TipTap 的 `useEditor` 每次提交
 * 都按引用比较 `content`、`extensions` 的每一项与 `editorProps`，不相等就 `setOptions`
 * ——重建十几个扩展、让 ProseMirror 做一轮视图更新。从前这三样每次渲染都是现造的，
 * 于是用户边看输出边打字时，每一帧都在和按键抢主线程。判据数的是 `setOptions`。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import { createRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  ComposerEditor,
  type ComposerEditorHandle,
} from '@/features/conversation/ui/composer/ComposerEditor.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function harness() {
  const handle = createRef<ComposerEditorHandle>();
  let bump = (): void => undefined;
  let label = (_next: string): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    const [ariaLabel, setAriaLabel] = useState('任务描述');
    bump = () => setTick((value) => value + 1);
    label = setAriaLabel;
    return (
      <div data-tick={tick}>
        <ComposerEditor
          ref={handle}
          text=""
          ariaLabel={ariaLabel}
          onChange={() => undefined}
          onSubmit={() => undefined}
        />
      </div>
    );
  }
  render(<Parent />);
  return { handle, bump: () => act(() => bump()), label: (next: string) => act(() => label(next)) };
}

it('父组件重渲时不 setOptions', async () => {
  const setOptions = vi.spyOn(Editor.prototype, 'setOptions');
  const view = harness();
  await waitFor(() => expect(view.handle.current).not.toBeNull());
  setOptions.mockClear();
  view.bump();
  view.bump();
  view.bump();
  expect(setOptions).not.toHaveBeenCalled();
});

it('读屏标签真变了，仍然更新到编辑器上', async () => {
  const view = harness();
  await waitFor(() => expect(view.handle.current).not.toBeNull());
  view.label('回复内容');
  await waitFor(() =>
    expect(document.querySelector('[data-composer-input]')?.getAttribute('aria-label')).toBe(
      '回复内容',
    ),
  );
});
