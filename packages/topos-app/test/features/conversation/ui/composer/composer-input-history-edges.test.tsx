/**
 * **输入框历史的边角：独立审查指出、原先没有用例守住的那几条。**
 *
 * 规格：`openspec/changes/topos-composer-input-history`。每一条都对应一个实测过的失败
 * 形态或一条规格条目；判据看的是编辑器里的正文（`serialized`）与 `setOptions` 次数。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Editor } from '@tiptap/core';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StarterKit from '@tiptap/starter-kit';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { caretAtEdge } from '@/features/conversation/ui/composer/composer-history.js';
import {
  ComposerEditor,
  type ComposerEditorHandle,
} from '@/features/conversation/ui/composer/ComposerEditor.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function editor(history: readonly string[]) {
  const handle = createRef<ComposerEditorHandle>();
  const view = render(
    <ComposerEditor ref={handle} text="" history={history} onChange={() => undefined} />,
  );
  await waitFor(() => expect(handle.current).not.toBeNull());
  document.querySelector<HTMLElement>('[data-composer-input]')!.focus();
  const rerender = (next: readonly string[]) =>
    view.rerender(
      <ComposerEditor ref={handle} text="" history={next} onChange={() => undefined} />,
    );
  return { handle, rerender, user: userEvent.setup() };
}

/*
 * 模型在跑时用户发的那句排着队，他接着写下一段、按 ↑ 回看；这时排队那句开跑，历史多出
 * 一条。从前这一刻浏览状态连同草稿一起清零，↓ 再也翻不回「写了一半」，且没有任何提示。
 */
it('浏览途中历史多了一条，草稿照样翻得回来', async () => {
  const { handle, rerender, user } = await editor(['A', 'B']);
  await user.keyboard('写了一半');
  await user.keyboard('{ArrowUp}');
  expect(handle.current?.serialized()).toBe('B');
  rerender(['A', 'B', 'C']);
  await user.keyboard('{ArrowDown}{ArrowDown}');
  expect(handle.current?.serialized()).toBe('写了一半');
});

it('带 Shift 的 ↑ 是扩选，不翻历史', async () => {
  const { handle, user } = await editor(['A']);
  await user.keyboard('一句');
  await user.keyboard('{Shift>}{ArrowUp}{/Shift}');
  expect(handle.current?.serialized()).toBe('一句');
});

/*
 * 选区与「不在末行」两条在判定函数这一层测：jsdom 没有排版，ProseMirror 在里面既造不出
 * 键盘扩选、也没法把光标上下挪一行，靠按键模拟的话这两条判定测不到。
 */
describe('caretAtEdge', () => {
  function editorWith(html: string): Editor {
    return new Editor({ extensions: [StarterKit], content: html });
  }

  it('有选区时两个方向都不算在边上', () => {
    const doc = editorWith('<p>一句话</p>');
    doc.commands.setTextSelection({ from: 1, to: 3 });
    expect(caretAtEdge(doc, 'up')).toBe(false);
    expect(caretAtEdge(doc, 'down')).toBe(false);
    doc.destroy();
  });

  it('两段正文：光标在第一段只算在首行，在第二段只算在末行', () => {
    const doc = editorWith('<p>第一行</p><p>第二行</p>');
    doc.commands.setTextSelection(2);
    expect([caretAtEdge(doc, 'up'), caretAtEdge(doc, 'down')]).toEqual([true, false]);
    doc.commands.setTextSelection(doc.state.doc.content.size - 1);
    expect([caretAtEdge(doc, 'up'), caretAtEdge(doc, 'down')]).toEqual([false, true]);
    doc.destroy();
  });

  it('硬换行算换行', () => {
    const doc = editorWith('<p>第一行<br>第二行</p>');
    doc.commands.setTextSelection(doc.state.doc.content.size - 1);
    expect(caretAtEdge(doc, 'up')).toBe(false);
    doc.destroy();
  });
});

it('历史多了一条，编辑器不重新配置（editorProps 身份不变）', async () => {
  const setOptions = vi.spyOn(Editor.prototype, 'setOptions');
  const { rerender } = await editor(['A']);
  setOptions.mockClear();
  rerender(['A', 'B']);
  expect(setOptions).not.toHaveBeenCalled();
});

/*
 * 翻出一句以 `/路径` 结尾的话，光标落在末尾，`/` 候选菜单随之弹出；从前菜单接走了方向键，
 * 历史既翻不上去也翻不回草稿。正在浏览时，上下键归历史。
 */
it('翻出的那句弹出了候选菜单，上下键仍然归历史', async () => {
  render(
    <AppComposer
      workspaceId="w1"
      sandboxMode="workspace-write"
      placement="launchpad"
      dispatch={() => undefined}
      history={['第一句', '看看 /tmp']}
    />,
  );
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
  input.focus();
  const user = userEvent.setup();
  await user.keyboard('{ArrowUp}');
  await waitFor(() => expect(input.textContent).toBe('看看 /tmp'));
  await user.keyboard('{ArrowUp}');
  await waitFor(() => expect(input.textContent).toBe('第一句'));
});
