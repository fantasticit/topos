import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type { Connection, ConnectorListing } from '@/surface/model/connector-types.js';
import { ConnectorManagement } from '@/surface/ui/ConnectorManagement.js';

afterEach(cleanup);

const connection: Connection = {
  id: 'c1',
  provider: 'wecom',
  name: '企业微信连接',
  revision: 1,
  workspaceId: 'w1',
  receive: true,
  send: false,
  allowedSenders: [],
  allowedGroups: [],
  sandboxMode: 'workspace-write',
  health: 'ready',
};

const data: ConnectorListing = {
  catalog: [],
  connections: [connection],
  bindings: [],
  deliveries: [],
  workspaces: [{ id: 'w1', name: '工作区' }],
};

/*
 * 连接详情里的删除确认气泡：Esc 先只收起气泡（被认领，不越过它去关连接详情或承载本界面的外层）。
 * 外层由 ui-api 客户端收起：它把没被 `preventDefault` / `stopPropagation` 认领的 Esc 转成
 * `surface.dismiss`，这里用同一判据、排在队尾的监听代表那一路。
 */
it('删除确认气泡开着时 Esc 只收起气泡并认领；再按 Esc 才轮到外层', async () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const onClose = vi.fn();
  render(
    <ConnectorManagement
      connection={connection}
      data={data}
      busy={false}
      error=""
      onClose={onClose}
      onUpdate={vi.fn()}
      onRemove={vi.fn()}
      onReauthorize={vi.fn()}
      onTest={vi.fn()}
      onRetry={vi.fn()}
    />,
  );
  const remove = await screen.findByRole('button', { name: '删除连接' });
  await user.click(remove);
  const confirmOpen = () =>
    [...document.querySelectorAll('.ant-popconfirm')].some(
      (node) => !node.classList.contains('ant-popover-hidden'),
    );
  await waitFor(() => expect(confirmOpen()).toBe(true));

  const dismissed: string[] = [];
  const platformDismiss = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.cancelBubble) {
      dismissed.push('outer');
    }
  };
  window.addEventListener('keydown', platformDismiss);
  // 焦点先移进气泡（键盘用户 Tab 进去的样子），收起后应回到触发它的按钮。
  document.querySelector<HTMLElement>('.ant-popconfirm .ant-btn:not(.ant-btn-primary)')?.focus();
  try {
    await user.keyboard('{Escape}');
    await waitFor(() => expect(confirmOpen()).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
    expect(dismissed).toEqual([]);
    expect(document.activeElement).toBe(remove);

    await user.keyboard('{Escape}');
    expect(dismissed).toEqual(['outer']);
  } finally {
    window.removeEventListener('keydown', platformDismiss);
  }
});

it('切换接收时只报告该开关在忙，并阻止写入用到未确认的设置', () => {
  render(
    <ConnectorManagement
      connection={connection}
      data={data}
      busy
      operation="receive"
      error=""
      onClose={vi.fn()}
      onUpdate={vi.fn()}
      onRemove={vi.fn()}
      onReauthorize={vi.fn()}
      onTest={vi.fn()}
      onRetry={vi.fn()}
    />,
  );
  const receive = screen.getByRole<HTMLButtonElement>('switch', { name: '接收任务' });
  const send = screen.getByRole<HTMLButtonElement>('switch', { name: '发送消息' });
  expect(receive.getAttribute('aria-busy')).toBe('true');
  expect(send.getAttribute('aria-busy')).toBe('false');
  expect(send.disabled).toBe(true);
});
