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
import userEvent from '@testing-library/user-event';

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
function open(task: ExternalTaskView, onRetry?: (text: string) => void): HTMLElement | null {
  const responses: Record<string, unknown> = {
    'external-agent.logs': [],
    'external-agent.input': '你好',
    'external-agent.tasks': [task],
    'external-agent.inspect': task,
    'external-agent.list': { profiles: [task.profile], checks: [] },
  };
  const controls = Object.keys(responses);
  const call = vi.fn(async (method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return [{ id: '@fixture/external-owner', controls }];
    }
    if (method === 'plugin.call') {
      return responses[(params as { readonly method?: string }).method ?? ''] ?? {};
    }
    throw new Error(`出现旧顶层调用：${method}`);
  });
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  render(
    <ExternalTaskDetails
      port={port}
      task={task}
      sessionId="owner"
      onClose={vi.fn()}
      onRetry={onRetry}
    />,
  );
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

/**
 * **同一份元信息只出现一次。**
 *
 * 实测那一幕：「交付」里一次执行目录，切到任何一个 tab 底部再来一次——三个 tab 就是三遍。
 * 根因是新的主线与旧的 tabs 并列着，两套都在。用户的原话是「整体要分明」。
 */
it('执行目录在整扇窗里只出现一次', () => {
  open(base);

  const shown = [...document.querySelectorAll('[data-external-detail-cwd]')];
  expect(shown).toHaveLength(1);
});

/*
 * **失败时第一屏只答两件事**：为什么砸的、现在能做什么。用量与日志退到下面——
 * 排障时才展开。
 */
it('失败时保留原因，有重试通道时确实提交本轮指令', async () => {
  const failed: ExternalTaskView = {
    ...base,
    status: 'failed',
    error: 'Credit balance is too low',
  };
  const retry = vi.fn();
  open(failed, retry);

  const reason = document.querySelector('[data-external-failure]');
  expect(reason?.textContent).toContain('Credit balance is too low');
  expect(document.querySelector('[data-external-retry]')).not.toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '重试这一轮' }));
  expect(retry).toHaveBeenCalledWith(base.turns![0]!.text);
});

it('未提供重试通道时不摆无法执行的重试按钮', () => {
  open({ ...base, status: 'failed', error: 'FAILED' });
  expect(document.querySelector('[data-external-retry]')).toBeNull();
});

/** 跑成功那一档不摆重试：没有可重试的东西，摆一个只会让人以为出了事。 */
it('成功时不摆重试', () => {
  open(base);

  expect(document.querySelector('[data-external-retry]')).toBeNull();
});
