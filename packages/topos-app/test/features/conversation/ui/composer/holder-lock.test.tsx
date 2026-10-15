/**
 * 归属插件缺席 / 未就绪时输入区的两档收起（S-APP-13a/b/c）：`input` 整块不可用、草稿保留；
 * `send` 草稿可编辑、发送禁用；提示卡的动作真实存在、在输入区之前可达。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { holderGateOf } from '@/features/conversation/model/composer/holder-gate.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { HolderNotice } from '@/features/conversation/ui/composer/HolderNotice.js';

afterEach(cleanup);

const HOLDER = '@fixture/holder';

function composer(lock: 'input' | 'send' | undefined, sent: unknown[]) {
  return (
    <AppComposer
      workspaceId="w"
      sandboxMode="workspace-write"
      placement="transcript"
      dispatch={() => undefined}
      onSend={(payload) => sent.push(payload)}
      lock={lock}
      lockDescription="notice-body"
    />
  );
}

function editor(): HTMLElement {
  return document.querySelector('[data-composer] [contenteditable]')!;
}

describe('输入区收起', () => {
  it('send 档：草稿可编辑，回车与圆钮都发不出去，解锁后照常发送', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const view = render(composer('send', sent));
    await user.click(editor());
    await user.keyboard('先写好的一句{Enter}');
    expect(sent).toEqual([]);
    expect(document.querySelector<HTMLButtonElement>('[data-composer-send]')?.disabled).toBe(true);
    expect(document.querySelector('form')?.getAttribute('aria-describedby')).toBe('notice-body');

    view.rerender(composer(undefined, sent));
    await user.click(document.querySelector('[data-composer-send]')!);
    expect(sent).toHaveLength(1);
  });

  // 不可聚焦与不可输入由浏览器按 `inert` 保证（jsdom 不实现），这里守标记落在整块输入区上。
  it('input 档：整块 inert 且 aria-disabled，发送钮同样禁用', () => {
    render(composer('input', []));
    const stack = document.querySelector('[data-composer-lock="input"]');
    expect(stack?.hasAttribute('inert')).toBe(true);
    expect(stack?.getAttribute('aria-disabled')).toBe('true');
    expect(stack?.contains(document.querySelector('[data-composer]'))).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-composer-send]')?.disabled).toBe(true);
  });
});

describe('提示卡', () => {
  const actions = () => ({ onOpenPlugins: vi.fn(), onNewTask: vi.fn(), onRetry: vi.fn() });

  it('已停用：role=status，动作去插件页', async () => {
    const user = userEvent.setup();
    const calls = actions();
    render(
      <HolderNotice
        gate={holderGateOf(HOLDER, [{ id: HOLDER, state: 'disabled' }])}
        bodyId="b"
        actions={calls}
      />,
    );
    expect(screen.getByRole('status').getAttribute('data-holder-notice')).toBe('blocked');
    await user.click(document.querySelector('[data-holder-action="plugins"]')!);
    expect(calls.onOpenPlugins).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-holder-action="new-task"]')).toBeNull();
  });

  it('不在目录：动作改为新建任务', async () => {
    const user = userEvent.setup();
    const calls = actions();
    render(<HolderNotice gate={holderGateOf(HOLDER, [])} bodyId="b" actions={calls} />);
    await user.click(document.querySelector('[data-holder-action="new-task"]')!);
    expect(calls.onNewTask).toHaveBeenCalledTimes(1);
  });

  it('启动失败：role=alert，重试与插件页两个动作；未就绪不摆动作', async () => {
    const user = userEvent.setup();
    const calls = actions();
    const view = render(
      <HolderNotice
        gate={holderGateOf(HOLDER, [{ id: HOLDER, state: 'failed' }])}
        bodyId="b"
        actions={calls}
      />,
    );
    expect(screen.getByRole('alert')).toBeDefined();
    await user.click(document.querySelector('[data-holder-action="retry"]')!);
    expect(calls.onRetry).toHaveBeenCalledTimes(1);
    view.rerender(
      <HolderNotice
        gate={holderGateOf(HOLDER, [{ id: HOLDER, state: 'activating' }])}
        bodyId="b"
        actions={calls}
      />,
    );
    expect(screen.getByRole('status').getAttribute('data-holder-notice')).toBe('starting');
    expect(document.querySelector('[data-holder-action]')).toBeNull();
  });
});
