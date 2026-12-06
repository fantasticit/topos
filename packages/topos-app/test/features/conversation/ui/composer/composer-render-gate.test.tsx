import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';

/*
 * 工具条里的页脚由输入框组件每渲染一次就渲染一次（没有记忆化），
 * 用它的渲染次数度量「整个输入框组件重渲染了几次」。
 */
const footerRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/features/conversation/ui/composer/ComposerFooter.js', () => ({
  ComposerFooter: () => {
    footerRenders.count++;
    return null;
  },
}));

afterEach(cleanup);
beforeEach(() => localStorage.clear());

async function mounted(send = vi.fn()) {
  const view = render(
    <ComposerToolbarProvider>
      <AppComposer
        draftKey="render-gate"
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={send}
        onStop={vi.fn()}
        modelReady
      />
    </ComposerToolbarProvider>,
  );
  const editor = await vi.waitFor(() => {
    const found = view.container.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
  return { view, editor, send };
}

it('连续键入普通正文时输入框组件只在空与非空切换时重渲染，不随每个字符重渲染', async () => {
  const { view, editor, send } = await mounted();
  const user = userEvent.setup();
  await user.type(editor, 'a');
  const afterFirst = footerRenders.count;
  await user.type(editor, 'bcdefghijklmnopqrst');
  expect(footerRenders.count - afterFirst).toBeLessThanOrEqual(1);

  // 少了重渲染也不能丢字：发送拿到的是完整正文。
  fireEvent.submit(view.container.querySelector('form')!);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]![0].text).toBe('abcdefghijklmnopqrst');
});

it('键入触发符后清单随每个字符更新，删空后发送钮回到不可发送', async () => {
  const { editor, view } = await mounted();
  const user = userEvent.setup();
  await user.type(editor, '/');
  const opened = footerRenders.count;
  await user.type(editor, 'ab');
  expect(footerRenders.count).toBeGreaterThan(opened);
  await user.type(editor, '{Backspace}{Backspace}{Backspace}');
  const send = () => view.container.querySelector<HTMLButtonElement>('[data-composer-send]')!;
  expect(send().getAttribute('aria-disabled')).toBe('true');
  await user.type(editor, 'hi');
  expect(send().getAttribute('aria-disabled')).toBeNull();
  await user.type(editor, '{Backspace}{Backspace}');
  expect(send().getAttribute('aria-disabled')).toBe('true');
});
