import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { ExternalTasks } from '@/features/external-agent/ui/ExternalTasks.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);
const profile = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  command: 'codex',
  enabled: true,
};

it('外部 Agent 独立标签可保存程序与模型，不需要滚到能力清单末尾', async () => {
  const port = {
    // `list` 一次交出档案与上一次的检查结论两样；这条用例不关心结论，给一张空表。
    list: vi.fn(async () => ({ profiles: [profile], checks: [] })),
    upsert: vi.fn(async () => undefined),
  } as unknown as ExternalAgentPort;
  render(<ConnectorsPane page="plugins" defaultTab="external-agents" externalAgents={port} />);
  await userEvent.type(await screen.findByLabelText('Codex 模型'), 'selected-model');
  await userEvent.click(screen.getByLabelText('保存 Codex 配置'));
  await waitFor(() =>
    expect(port.upsert).toHaveBeenCalledWith({ ...profile, model: 'selected-model' }),
  );
  expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-controls')).toBe(
    screen.getByLabelText('Codex 模型').closest('[role="tabpanel"]')?.id,
  );
});

it('失败任务的配置动作直接交给宿主导航，详情按当前任务打开', async () => {
  const onConfigure = vi.fn();
  const task = {
    id: 'task',
    task: '检查输入',
    sessionId: 'child',
    ownerSessionId: 'parent',
    delivery: 'conversation',
    profile,
    status: 'failed',
    revision: 2,
    error: 'provider failure',
    directory: { project: 'D:/project', cwd: 'D:/project' },
    queue: [],
  } as ExternalTaskView;
  const port = {
    logs: vi.fn(async () => []),
    diff: vi.fn(async () => ({ files: [], patch: '', fingerprint: 'review' })),
  } as unknown as ExternalAgentPort;
  render(
    <ExternalTasks
      port={port}
      tasks={[task]}
      sessionId="parent"
      onOpen={vi.fn()}
      onConfigure={onConfigure}
    />,
  );
  await userEvent.click(screen.getByLabelText('配置 Codex'));
  expect(onConfigure).toHaveBeenCalledTimes(1);
});
