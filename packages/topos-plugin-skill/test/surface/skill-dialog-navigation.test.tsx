// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { SkillCatalog } from '@/surface/standalone.js';

beforeAll(() => {
  const computed = window.getComputedStyle.bind(window);
  window.getComputedStyle = (element: Element) => computed(element);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
  Object.defineProperty(window, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
});
afterEach(cleanup);

function fixture(call: PluginSurfaceClient['call']) {
  const client = {
    call,
    callControl: vi.fn(async (method: string) => {
      if (method === 'skill.list') {
        return [{ name: 'research', origin: 'user' }];
      }
      return method === 'skill.read' ? { body: '# Research' } : {};
    }),
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  } satisfies PluginSurfaceClient;
  return render(
    <SkillCatalog
      client={client}
      listing={{ currentWorkspaceId: 'ws', workspaces: [{ id: 'ws', name: '工作区' }] }}
    />,
  );
}

it('保留目录挂载时，启动请求尚未返回也先关闭详情，之后可以重新打开', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const call = vi.fn(() => pending);
  const view = fixture(call);
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(await screen.findByRole('button', { name: '查看research' }));
  await user.click(await screen.findByRole('button', { name: '使用此技能新建对话' }));
  expect(call).toHaveBeenCalledWith('conversation.create', { prompt: '@skill{research}' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(view.container.querySelector('.skill-card')).not.toBeNull();
  await act(async () => {
    finish({});
  });
  await user.click(screen.getByRole('button', { name: '查看research' }));
  expect(await screen.findByRole('dialog')).not.toBeNull();
});

it('创建失败被捕获并允许从同一技能重试，不留下旧详情弹窗', async () => {
  const call = vi.fn().mockRejectedValueOnce(new Error('暂时无法创建对话')).mockResolvedValue({});
  fixture(call);
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(await screen.findByRole('button', { name: '查看research' }));
  await user.click(await screen.findByRole('button', { name: '使用此技能新建对话' }));
  await screen.findByRole('alert');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(screen.getByRole('button', { name: '查看research' }));
  await user.click(await screen.findByRole('button', { name: '使用此技能新建对话' }));
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
