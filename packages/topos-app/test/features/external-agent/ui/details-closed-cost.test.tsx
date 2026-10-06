/**
 * **详情抽屉关上之后，里面的东西不再随每一帧重画。**
 *
 * 任务卡片那一排挂在转录底部，随根组件每帧重渲。抽屉开过一次之后，选中的任务一直留着，
 * 抽屉组件也一直挂着；底层抽屉关着时默认不销毁内容，于是那几页（对话轮次、执行记录
 * 最多三十张步骤卡）在关着的状态下照样每帧重画。判据数的是轮次信息那一格的渲染次数。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ExternalTaskView } from '@/features/external-agent/model/types.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const counts = vi.hoisted(() => ({ info: 0 }));

vi.mock('@/features/external-agent/ui/ExternalTurnInfo.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/external-agent/ui/ExternalTurnInfo.js')>();
  return {
    ...actual,
    ExternalTurnInfo: (props: Parameters<typeof actual.ExternalTurnInfo>[0]) => {
      counts.info += 1;
      return actual.ExternalTurnInfo(props);
    },
  };
});

const { ExternalTaskDetails } = await import('@/features/external-agent/ui/ExternalTaskDetails.js');

afterEach(cleanup);

const TASK: ExternalTaskView = {
  id: 'task',
  sessionId: 'external',
  ownerSessionId: 'owner',
  task: '修改文件',
  status: 'completed',
  revision: 3,
  profile: {
    id: 'claude',
    name: 'Claude Code',
    provider: 'claude',
    command: 'claude',
    enabled: true,
  },
  directory: { project: '/ws', cwd: '/tree' },
  queue: [],
  turns: [{ id: 'turn-1', text: '你好', at: 1, status: 'completed' }],
};

it('关上之后，父组件重渲不再画里面的内容', async () => {
  const call = vi.fn(async (method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/external-owner',
          controls: ['external-agent.logs', 'external-agent.input'],
        },
      ];
    }
    if (method === 'plugin.call') {
      return (params as { readonly method?: string }).method === 'external-agent.logs'
        ? []
        : '你好';
    }
    return null;
  });
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  let setOpen = (_open: boolean): void => undefined;
  let bump = (): void => undefined;
  function Parent() {
    const [open, set] = useState(true);
    const [tick, setTick] = useState(0);
    setOpen = set;
    bump = () => setTick((value) => value + 1);
    return (
      <div data-tick={tick}>
        <ExternalTaskDetails
          open={open}
          port={port}
          task={TASK}
          sessionId="owner"
          onClose={() => undefined}
        />
      </div>
    );
  }
  render(<Parent />);
  expect(counts.info).toBeGreaterThan(0);
  act(() => setOpen(false));
  await waitFor(
    () => expect(document.querySelector('[data-external-delivered="task"]')).toBeNull(),
    { timeout: 10_000 },
  );
  counts.info = 0;
  act(() => bump());
  act(() => bump());
  expect(counts.info).toBe(0);
});
