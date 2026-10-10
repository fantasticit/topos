import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalTasks } from '@/surface/ui/ExternalTasks.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/surface/model/types.js';

afterEach(cleanup);
const port = { scopeId: 'workspace' } as ExternalAgentPort;
const task = {
  id: 'one',
  ownerSessionId: 'current',
  sessionId: 'native',
  status: 'running',
  task: '检查发布清单',
  profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
  queue: [],
  revision: 1,
  directory: { project: '/project', cwd: '/project' },
} as ExternalTaskView;

it('本会话没有外部任务时分区没有内容；有就直接是运行列表，不再有悬浮入口或第二层抽屉', () => {
  const props = { port, onOpen: vi.fn(), onInspect: vi.fn() };
  const view = render(<ExternalTasks {...props} tasks={[task]} sessionId="other" />);
  expect(document.querySelector('[data-agent-activity-panel]')).toBeNull();
  view.rerender(<ExternalTasks {...props} tasks={[task]} sessionId="current" />);
  expect(document.querySelector('[data-agent-activity-panel]')).not.toBeNull();
  expect(screen.queryByRole('button', { name: /展开 Agent 运行/u })).toBeNull();
  expect(document.querySelector('.ant-drawer')).toBeNull();
  view.rerender(
    <ExternalTasks {...props} tasks={[{ ...task, status: 'completed' }]} sessionId="current" />,
  );
  expect(document.querySelector('[data-agent-activity-panel]')).not.toBeNull();
  view.rerender(<ExternalTasks {...props} tasks={[]} sessionId="current" />);
  expect(document.querySelector('[data-agent-activity-panel]')).toBeNull();
});
