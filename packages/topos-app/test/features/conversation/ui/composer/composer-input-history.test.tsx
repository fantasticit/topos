/**
 * **在输入框里按上下键，翻出这条会话里说过的话。**
 *
 * 规格在 `openspec/changes/topos-composer-input-history`：光标在首行时 ↑ 往前翻，
 * 正在浏览且光标在末行时 ↓ 往回翻、翻过最新一条恢复草稿；候选菜单开着时方向键归菜单；
 * 手动改一下就退出浏览。判据看的是编辑器里的正文（`serialized`），不看文案样式。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, expect, it } from 'vitest';

import {
  ComposerEditor,
  type ComposerEditorHandle,
} from '@/features/conversation/ui/composer/ComposerEditor.js';

afterEach(cleanup);

const HISTORY = ['第一句', '第二句 @expert{researcher}', '第三句'];

async function editor(props: { history?: readonly string[]; onKey?: () => boolean } = {}) {
  const handle = createRef<ComposerEditorHandle>();
  render(
    <ComposerEditor
      ref={handle}
      text=""
      history={props.history ?? HISTORY}
      onChange={() => undefined}
      {...(props.onKey === undefined ? {} : { onKey: props.onKey })}
    />,
  );
  await waitFor(() => expect(handle.current).not.toBeNull());
  const input = document.querySelector<HTMLElement>('[data-composer-input]')!;
  input.focus();
  return { handle, input, user: userEvent.setup() };
}

it('↑ 从最新的一条往前翻，到最早那条停住', async () => {
  const { handle, user } = await editor();
  await user.keyboard('{ArrowUp}');
  expect(handle.current?.serialized()).toBe('第三句');
  await user.keyboard('{ArrowUp}');
  expect(handle.current?.serialized()).toBe('第二句 @expert{researcher}');
  await user.keyboard('{ArrowUp}{ArrowUp}');
  expect(handle.current?.serialized()).toBe('第一句');
});

it('引用原样恢复成芯片', async () => {
  const { user } = await editor();
  await user.keyboard('{ArrowUp}{ArrowUp}');
  expect(document.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
});

it('↓ 往回翻，翻过最新一条恢复原来那段草稿', async () => {
  const { handle, user } = await editor();
  await user.keyboard('写了一半');
  await user.keyboard('{ArrowUp}{ArrowUp}');
  await user.keyboard('{ArrowDown}');
  expect(handle.current?.serialized()).toBe('第三句');
  await user.keyboard('{ArrowDown}');
  expect(handle.current?.serialized()).toBe('写了一半');
});

it('光标不在首行时 ↑ 照常移动光标，不换正文', async () => {
  const { handle, user } = await editor();
  await user.keyboard('第一行{Shift>}{Enter}{/Shift}第二行');
  await user.keyboard('{ArrowUp}');
  expect(handle.current?.serialized()).toContain('第二行');
});

it('翻出来之后手动改一下，就退出浏览：↓ 不再换正文', async () => {
  const { handle, user } = await editor();
  await user.keyboard('{ArrowUp}');
  await user.keyboard('！');
  await user.keyboard('{ArrowDown}');
  expect(handle.current?.serialized()).toBe('第三句！');
});

it('候选菜单接走了按键时，历史不接管', async () => {
  const { handle, user } = await editor({ onKey: () => true });
  await user.keyboard('{ArrowUp}');
  expect(handle.current?.serialized()).toBe('');
});
