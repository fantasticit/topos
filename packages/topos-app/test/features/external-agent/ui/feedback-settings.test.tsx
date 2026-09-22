import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { ExternalAgentCenter } from '@/features/external-agent/ui/ExternalAgentCenter.js';
import { ExternalTasks } from '@/features/external-agent/ui/ExternalTasks.js';
import { MonitorCard } from '@/features/external-agent/ui/MonitorCard.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);

it('运行卡片用显示名称呈现引用，定位动作仍使用宿主提供的回调', async () => {
  const open = vi.fn();
  render(
    <MonitorCard
      row={{
        id: 'one',
        workspaceId: 'w',
        ownerSessionId: 's',
        title: '@agent{codex|Codex} 验收',
        profile,
        status: 'completed',
        revision: 1,
        updatedAt: 1,
        queued: 0,
        needsAttention: false,
      }}
      online
      onOpen={open}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: '@Codex 验收' }));
  expect(open).toHaveBeenCalledOnce();
});
const profile = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  command: 'codex',
  enabled: true,
};
const policy = { enabled: true, warnRatio: 0.7, rotateRatio: 0.8, maxTurns: 12 };

it('接入页不编辑会话策略，设置导航中的策略能真实保存', async () => {
  const save = vi.fn(async () => {});
  const port = {
    list: async () => ({
      profiles: [profile],
      checks: [],
      continuation: policy,
      incrementalContext: true,
    }),
    setContextPolicy: save,
  } as unknown as ExternalAgentPort;
  const view = render(<ExternalAgentCenter port={port} />);
  await screen.findByLabelText('Codex 程序路径');
  expect(screen.queryByRole('spinbutton')).toBeNull();
  view.unmount();
  render(<AppSettings scheme="light" dispatch={vi.fn()} externalAgents={port} />);
  await userEvent.click(screen.getByRole('button', { name: 'Agent 对话' }));
  fireEvent.change(await screen.findByRole('spinbutton', { name: '周期轮次' }), {
    target: { value: '2' },
  });
  await userEvent.click(screen.getByRole('button', { name: '保存续接设置' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ ...policy, maxTurns: 2 }));
});

it('真实完成通知刷新观测，不覆盖正在编辑的配置或触发额外认证检查', async () => {
  let changed!: () => void;
  let at = 1;
  const check = vi.fn();
  const port = {
    list: async () => ({
      profiles: [profile],
      checks: [
        {
          profileId: 'codex',
          state: at === 1 ? 'auth-unknown' : 'ready',
          checkedAt: at,
          ...(at > 1 ? { evidence: 'execution', successfulAt: at } : {}),
        },
      ],
    }),
    watchCatalog(callback: () => void) {
      changed = callback;
      return () => {};
    },
    check,
  } as unknown as ExternalAgentPort;
  render(<ExternalAgentCenter port={port} />);
  await screen.findByLabelText('Codex 程序路径');
  at = 2;
  act(() => changed());
  await waitFor(() =>
    expect(document.querySelector('[data-availability]')?.getAttribute('data-evidence')).toBe(
      'execution',
    ),
  );
  await userEvent.type(screen.getByLabelText('Codex 程序路径'), '-new');
  at = 3;
  act(() => changed());
  await waitFor(() =>
    expect(screen.getByLabelText('Codex 程序路径')).toHaveProperty('value', 'codex-new'),
  );
  expect(document.querySelector('[data-availability]')).toBeNull();
  expect(check).not.toHaveBeenCalled();
});

it('运行入口按任务隔离实例，切换工作区后可定位原对话', async () => {
  const tasks = ['one', 'two'].map((id) => ({
    id,
    ownerSessionId: id,
    sessionId: id,
    profile,
    task: id,
    status: 'completed',
    queue: [],
    revision: 1,
    directory: { project: '/project', cwd: '/project' },
  })) as ExternalTaskView[];
  const port = { list: async () => ({ profiles: [], checks: [] }) } as unknown as ExternalAgentPort;
  const open = vi.fn();
  render(<ExternalTasks port={port} tasks={tasks} sessionId="one" onOpen={open} />);
  expect(document.querySelector('[data-external-task]')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /Agent 运行/u }));
  expect(document.querySelectorAll('[data-external-task]')).toHaveLength(1);
  await userEvent.click(screen.getByText('整个工作区'));
  expect(document.querySelectorAll('[data-external-task]')).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'two' }));
  expect(open).toHaveBeenCalledWith('two');
});

it('悬浮入口可用键盘打开，关闭后返回入口焦点', async () => {
  const port = {
    scopeId: 'workspace',
    list: async () => ({ profiles: [], checks: [] }),
  } as unknown as ExternalAgentPort;
  const task = {
    id: 'one',
    ownerSessionId: 'one',
    sessionId: 'native',
    profile,
    task: 'TASK',
    status: 'completed',
    queue: [],
    revision: 1,
    directory: { project: '/project', cwd: '/project' },
  } as ExternalTaskView;
  render(<ExternalTasks port={port} tasks={[task]} sessionId="one" onOpen={vi.fn()} />);
  const trigger = screen.getByRole('button', { name: /展开 Agent 运行/u });
  trigger.focus();
  await userEvent.keyboard('{Enter}');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
});
