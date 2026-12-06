/**
 * **运行中插话（U08）的输入框一侧**：发送方式菜单何时出现、`Enter` / `⌥ Enter` / 菜单各送出哪种、
 * 不收插话时退回排队、菜单的键盘路径。断言落在交出去的那一格与可达状态上，不断言文案与颜色。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

let sequence = 0;

async function composer(props: { busy?: boolean; steerable?: boolean }) {
  const onSend = vi.fn();
  const view = render(
    <ComposerToolbarProvider>
      <AppComposer
        draftKey={`steer-${String(++sequence)}`}
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={onSend}
        onStop={vi.fn()}
        modelReady
        {...props}
      />
    </ComposerToolbarProvider>,
  );
  const editor = await vi.waitFor(() => {
    const found = view.container.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
  return { view, editor, onSend, user: userEvent.setup() };
}

const trigger = (view: ReturnType<typeof render>) =>
  view.container.querySelector<HTMLButtonElement>('[data-composer-delivery="trigger"]');
const option = (name: 'steer' | 'queue') =>
  document.querySelector<HTMLButtonElement>(`[data-composer-delivery-option="${name}"]`);
const sentDelivery = (onSend: ReturnType<typeof vi.fn>) =>
  (onSend.mock.calls.at(-1)?.[0] as { delivery?: string } | undefined)?.delivery;

it('空闲时没有发送方式菜单；运行中草稿为空也没有（圆钮仍是停止）', async () => {
  const idle = await composer({ steerable: true });
  await idle.user.type(idle.editor, '改文档');
  expect(trigger(idle.view)).toBeNull();
  cleanup();
  const running = await composer({ busy: true, steerable: true });
  expect(trigger(running.view)).toBeNull();
  await running.user.type(running.editor, '别改 README');
  expect(trigger(running.view)).not.toBeNull();
});

it('收插话时 Enter 插话、⌥ Enter 排队；空闲时提交不带插话', async () => {
  const running = await composer({ busy: true, steerable: true });
  await running.user.type(running.editor, '别改 README{Enter}');
  await waitFor(() => expect(running.onSend).toHaveBeenCalledTimes(1));
  expect(sentDelivery(running.onSend)).toBe('steer');

  await running.user.type(running.editor, '然后跑测试');
  await running.user.keyboard('{Alt>}{Enter}{/Alt}');
  await waitFor(() => expect(running.onSend).toHaveBeenCalledTimes(2));
  expect(sentDelivery(running.onSend)).toBeUndefined();
  cleanup();

  const idle = await composer({ steerable: true });
  await idle.user.type(idle.editor, '新的一轮{Enter}');
  await waitFor(() => expect(idle.onSend).toHaveBeenCalledTimes(1));
  expect(sentDelivery(idle.onSend)).toBeUndefined();
});

it('不收插话时插话不可选、排队是默认：Enter 与圆钮都排队', async () => {
  const running = await composer({ busy: true, steerable: false });
  await running.user.type(running.editor, '别改 README');
  fireEvent.click(trigger(running.view)!);
  expect(option('steer')?.disabled).toBe(true);
  expect(option('queue')?.dataset.default).toBe('true');
  fireEvent.keyDown(option('queue')!, { key: 'Escape' });

  await running.user.type(running.editor, '{Enter}');
  await waitFor(() => expect(running.onSend).toHaveBeenCalledTimes(1));
  expect(sentDelivery(running.onSend)).toBeUndefined();
});

it('菜单：插话是默认项；↑↓ 在两项间移动，选排队即送出排队；Esc 关闭并把焦点还给输入框', async () => {
  const running = await composer({ busy: true, steerable: true });
  await running.user.type(running.editor, '别改 README');
  fireEvent.click(trigger(running.view)!);
  await waitFor(() => expect(document.activeElement).toBe(option('steer')));
  expect(option('steer')?.dataset.default).toBe('true');

  fireEvent.keyDown(option('steer')!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(option('queue'));
  fireEvent.keyDown(option('queue')!, { key: 'Escape' });
  await waitFor(() => expect(option('queue')).toBeNull());
  await waitFor(() => expect(running.view.container.contains(document.activeElement)).toBe(true));
  expect(document.activeElement?.closest('[data-composer-input]')).not.toBeNull();
  expect(running.onSend).not.toHaveBeenCalled();

  fireEvent.click(trigger(running.view)!);
  fireEvent.click(option('queue')!);
  await waitFor(() => expect(running.onSend).toHaveBeenCalledTimes(1));
  expect(sentDelivery(running.onSend)).toBeUndefined();

  await running.user.type(running.editor, '只改 docs');
  fireEvent.click(trigger(running.view)!);
  fireEvent.click(option('steer')!);
  await waitFor(() => expect(running.onSend).toHaveBeenCalledTimes(2));
  expect(sentDelivery(running.onSend)).toBe('steer');
});
