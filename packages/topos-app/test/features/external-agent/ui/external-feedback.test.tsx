import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalAgentCenter } from '@/features/external-agent/ui/ExternalAgentCenter.js';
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

/**
 * **这块配置面现在挂在「智能体 → Agent 运行时」那一档里**（`topos-agent-ia` 第 4 步），
 * 不再是「插件」页的一个页签。它由宿主渲染、经 `SurfaceContext.externalAgentsSlot`
 * 交给那一屏摆位置，因此这里直接渲染它本身——套一层已经不摆它的页面只会把这条
 * 用例钉在一个不存在的位置上。
 */
it('Agent 运行时配置面可保存程序与模型', async () => {
  const port = {
    // `list` 一次交出档案与上一次的检查结论两样；这条用例不关心结论，给一张空表。
    list: vi.fn(async () => ({ profiles: [profile], checks: [] })),
    upsert: vi.fn(async () => undefined),
  } as unknown as ExternalAgentPort;
  render(<ExternalAgentCenter port={port} />);
  await userEvent.type(await screen.findByLabelText('Codex 模型'), 'selected-model');
  await userEvent.click(screen.getByLabelText('保存 Codex 配置'));
  await waitFor(() =>
    expect(port.upsert).toHaveBeenCalledWith({ ...profile, model: 'selected-model' }),
  );
});

it('从悬浮入口打开失败任务详情时读取对应会话和任务', async () => {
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
    inspect: vi.fn(async () => task),
    list: vi.fn(async () => ({ profiles: [profile], checks: [] })),
    logs: vi.fn(async () => []),
    diff: vi.fn(async () => ({ files: [], patch: '', fingerprint: 'review' })),
  } as unknown as ExternalAgentPort;
  render(<ExternalTasks port={port} tasks={[task]} sessionId="parent" onOpen={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: '展开 Agent 运行' }));
  await userEvent.click(screen.getByRole('button', { name: '查看 Codex 执行详情' }));
  await waitFor(() => expect(port.inspect).toHaveBeenCalledWith('parent', 'task'));
  await screen.findByRole('tab', { name: '上下文' });
});
