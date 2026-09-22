import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalTaskDetails } from '@/features/external-agent/ui/ExternalTaskDetails.js';
import { ExternalContext } from '@/features/external-agent/ui/ExternalContext.js';
import { HandoffHistory } from '@/features/external-agent/ui/HandoffHistory.js';
import { AgentConversationSettings } from '@/features/external-agent/ui/AgentConversationSettings.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';
afterEach(cleanup);

it('上下文详情只提供一处交接操作，历史使用参与者名称', async () => {
  const target = {
    id: 'private-runtime-key',
    name: '审阅助手',
    provider: 'claude',
    command: 'claude',
    enabled: true,
  };
  const task = {
    id: 'task',
    ownerSessionId: 'owner',
    sessionId: 'session',
    status: 'completed',
    profile: target,
    task: 'review',
    directory: { project: '/p', cwd: '/p' },
    queue: [],
    revision: 1,
    handoffs: [{ id: 'h', targets: [target.id], status: 'dispatched' }],
  } as unknown as ExternalTaskView;
  const pause = vi.fn(async () => {});
  const port = {
    list: async () => ({ profiles: [target], checks: [] }),
    tasks: async () => [task],
    logs: async () => [],
    pauseHandoffs: pause,
  } as unknown as ExternalAgentPort;
  render(
    <ExternalTaskDetails
      port={port}
      task={task}
      sessionId="owner"
      initialTab="context"
      onClose={vi.fn()}
    />,
  );
  await waitFor(() => expect(screen.getByRole('listitem').textContent).toContain(target.name));
  expect(screen.getByRole('listitem').textContent).not.toContain(target.id);
  const controls = screen.getAllByRole('button', { name: /暂停.*交接/u });
  expect(controls).toHaveLength(1);
  await userEvent.click(controls[0]!);
  expect(pause).toHaveBeenCalledWith('owner', 'task', true);
});

it('对话设置读取失败能就地重试，成功后恢复表单', async () => {
  const list = vi
    .fn()
    .mockRejectedValueOnce(new Error('BACKEND_FAILED'))
    .mockResolvedValue({
      profiles: [],
      checks: [],
      continuation: { enabled: true, warnRatio: 0.7, rotateRatio: 0.8, maxTurns: 12 },
    });
  render(<AgentConversationSettings port={{ list } as unknown as ExternalAgentPort} />);
  await userEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  await screen.findByRole('spinbutton', { name: '周期轮次' });
  expect(list).toHaveBeenCalledTimes(2);
});

it('上下文操作失败后只重新读取状态，不重复提交操作', async () => {
  const task = {
    id: 'task',
    ownerSessionId: 'owner',
    sessionId: 'native',
    status: 'completed',
    profile: { id: 'p', name: 'Agent', provider: 'codex', command: 'codex', enabled: true },
    task: 'review',
    directory: { project: '/p', cwd: '/p' },
    queue: [],
    revision: 1,
  } as ExternalTaskView;
  const pause = vi.fn().mockRejectedValue(new Error('ACTION_FAILED'));
  const refresh = vi
    .fn()
    .mockRejectedValueOnce(new Error('READ_FAILED'))
    .mockResolvedValue(undefined);
  const port = {
    list: async () => ({ profiles: [], checks: [] }),
    pauseContinuation: pause,
  } as unknown as ExternalAgentPort;
  render(
    <ExternalContext
      port={port}
      task={task}
      sessionId="owner"
      refresh={refresh}
      onInput={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: '暂停自动续接' }));
  await userEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  await userEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '重新加载' })).toBeNull());
  expect(pause).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('参与者名称读取失败后可重新加载并映射实际名称', async () => {
  const list = vi
    .fn()
    .mockRejectedValueOnce(new Error('READ_FAILED'))
    .mockResolvedValue({ profiles: [{ id: 'private-key', name: '审阅助手' }], checks: [] });
  render(
    <HandoffHistory
      port={{ list } as unknown as ExternalAgentPort}
      items={[{ id: 'h', targets: ['private-key'], status: 'dispatched' }]}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  await waitFor(() => expect(screen.getByRole('listitem').textContent).toContain('审阅助手'));
  expect(list).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('listitem').textContent).not.toContain('private-key');
});
