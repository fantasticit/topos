import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalTasks } from '@/features/external-agent/ui/ExternalTasks.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);
const port = { scopeId: 'workspace' } as ExternalAgentPort;
const task = { id: 'one', ownerSessionId: 'current', status: 'running' } as ExternalTaskView;

it('工作区存在也不在没有外部调用的对话中提供运行入口', () => {
  render(<ExternalTasks port={port} tasks={[]} sessionId="current" onOpen={vi.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('仅当前对话的调用记录能显示入口，完成后仍可查阅，切换后不残留', () => {
  const props = { port, onOpen: vi.fn() };
  const view = render(<ExternalTasks {...props} tasks={[task]} sessionId="other" />);
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(<ExternalTasks {...props} tasks={[task]} sessionId="current" />);
  expect(screen.getByRole('button', { name: /展开 Agent 运行/u })).toBeTruthy();
  view.rerender(
    <ExternalTasks {...props} tasks={[{ ...task, status: 'completed' }]} sessionId="current" />,
  );
  expect(screen.getByRole('button', { name: /展开 Agent 运行/u })).toBeTruthy();
  view.rerender(<ExternalTasks {...props} tasks={[]} sessionId="other" />);
  expect(screen.queryByRole('button')).toBeNull();
});
