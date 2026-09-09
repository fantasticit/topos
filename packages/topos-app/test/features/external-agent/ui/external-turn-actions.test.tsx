import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalTurnActions } from '@/features/external-agent/ui/ExternalTurnActions.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);
it('消息操作读取指定轮次的真实输入，默认不拉取整个执行日志', async () => {
  const input = vi.fn(async () => 'DELIVERED_HISTORY_AND_INSTRUCTION');
  const logs = vi.fn(async () => []);
  const port = { input, logs } as unknown as ExternalAgentPort;
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'completed',
    task: 'CURRENT',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      { id: 'old', text: 'OLD', at: 1, status: 'completed' },
      { id: 'new', text: 'NEW', at: 2, status: 'completed' },
    ],
  } as ExternalTaskView;
  render(<ExternalTurnActions port={port} task={task} sessionId="parent" instructionId="old" />);
  await userEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(input).toHaveBeenCalledWith('parent', 'task', 'old'));
  expect(logs).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog').textContent).toContain('DELIVERED_HISTORY_AND_INSTRUCTION');
});

it('点击紧凑用量直接打开对应轮次的用量页，不加载输入或日志', async () => {
  const input = vi.fn(async () => 'INPUT');
  const logs = vi.fn(async () => []);
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
    status: 'completed',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      {
        id: 'turn',
        text: 'TASK',
        at: 1,
        status: 'completed',
        usage: {
          inputTokens: 10000,
          outputTokens: 20,
          cachedInputTokens: 9000,
          cacheWriteInputTokens: 0,
        },
      },
    ],
  } as ExternalTaskView;
  render(
    <ExternalTurnActions
      port={{ input, logs } as unknown as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: '查看本轮 Token 用量' }));
  expect(screen.getByRole('tab', { selected: true }).textContent).toContain('用量');
  expect(input).not.toHaveBeenCalled();
  expect(logs).not.toHaveBeenCalled();
});

it('用量箭头为输入向上、输出向下，执行中未报告只显示轻量统计中', () => {
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'running',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [{ id: 'turn', text: 'TASK', at: 1, status: 'running' }],
  } as ExternalTaskView;
  render(
    <ExternalTurnActions
      port={{} as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  expect(screen.getByRole('status', { name: '用量统计中' }).textContent).toBe('统计中');
});

it('已有用量按输入向上、输出向下呈现', () => {
  const task = {
    id: 'task',
    sessionId: 'child',
    ownerSessionId: 'parent',
    revision: 1,
    profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
    status: 'completed',
    task: 'TASK',
    directory: { cwd: 'C:/project', project: 'C:/project' },
    queue: [],
    turns: [
      {
        id: 'turn',
        text: 'TASK',
        at: 1,
        status: 'completed',
        usage: {
          inputTokens: 1000,
          outputTokens: 20,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
        },
      },
    ],
  } as ExternalTaskView;
  render(
    <ExternalTurnActions
      port={{} as ExternalAgentPort}
      task={task}
      sessionId="parent"
      instructionId="turn"
    />,
  );
  const usage = screen.getByRole('button', { name: '查看本轮 Token 用量' });
  expect(usage.textContent).toContain('1.0k');
  expect(usage.textContent).toContain('20');
  expect(usage.querySelectorAll('svg')).toHaveLength(2);
  expect(usage.querySelectorAll('svg')[0]?.getAttribute('class')).toContain('arrow-up');
  expect(usage.querySelectorAll('svg')[1]?.getAttribute('class')).toContain('arrow-down');
});
