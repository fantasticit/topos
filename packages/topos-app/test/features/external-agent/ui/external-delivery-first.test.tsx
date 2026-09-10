/**
 * **执行详情第一屏答"它干了什么"，不是"我发了什么给它"。**
 *
 * 这扇窗此前第一屏是「本轮指令」＋「实际发送内容」，而那个 tab 的名字叫「交付内容」
 * ——名不副实：里面装的是**发出去的东西**。实测那一幕是同一句「你好」在第一屏被摆了两遍，
 * 而用户打开它想知道的是改了哪些文件、在哪儿干的、最后说了什么。
 *
 * 溯源那几段没有被删掉，是降为次级：需要审计时才去看。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ExternalTaskDetails } from '@/features/external-agent/ui/ExternalTaskDetails.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ExternalTaskView } from '@/features/external-agent/model/types.js';

afterEach(cleanup);

const base: ExternalTaskView = {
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
  turns: [
    {
      id: 'turn-1',
      text: '你好',
      at: 1,
      status: 'completed',
      usage: {
        inputTokens: 19300,
        outputTokens: 110,
        cachedInputTokens: 10000,
        cacheWriteInputTokens: 0,
      },
    },
  ],
};

/** 这扇窗渲染在 portal 里，因此查的是文档而不是 render 交回的那个容器。 */
function open(task: ExternalTaskView): HTMLElement | null {
  const call = vi.fn(async (method: string) => (method === 'external-agent.logs' ? [] : {}));
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  render(<ExternalTaskDetails port={port} task={task} sessionId="owner" onClose={vi.fn()} />);
  return document.querySelector('[data-external-delivery]');
}

it('第一屏是交付概览，用量与执行目录一眼可见', () => {
  const summary = open(base);

  expect(summary).not.toBeNull();
  expect(summary?.textContent).toContain('/tree');
  // 用量摆在第一屏：它答"这一轮花了多少"，而不该藏进另一个 tab。
  expect(summary?.textContent).toContain('19,300');
});

/*
 * **没有隔离工作树时说清楚为什么没有差异。**
 *
 * 非 Git 目录、以及一个还没有任何提交的仓库，都在原地执行——那是刻意的降级
 * （`workspace.ts` 的 `prepare`）。第一屏若只是空着，用户会以为"它什么都没干"。
 */
it('没有工作树时，第一屏说得出为什么没有文件差异', () => {
  expect(open(base)?.textContent).toContain('没有');
});

it('有工作树时，第一屏指得到审阅入口', () => {
  const withGit: ExternalTaskView = {
    ...base,
    directory: {
      ...base.directory,
      git: { repository: '/ws', worktree: '/tree', taskBranch: 'x/task', head: 'base' },
    },
  };
  expect(open(withGit)?.textContent).toContain('文件差异');
});

/** 发出去的东西还在，只是不再占第一屏，且名字改成它实际装的东西。 */
it('发送内容降为次级，且名副其实', () => {
  open(base);

  expect(screen.getByRole('tab', { name: '发送内容' })).not.toBeNull();
  expect(screen.queryByRole('tab', { name: '交付内容' })).toBeNull();
});
