/**
 * **成员的结论从任务自己身上取，不从派活方的对话收件箱取。**
 *
 * 实测（`openspec/changes/topos-team-external-convergence/diagnosis-team-dispatch.md` §三）：
 * `task-execution.ts` 的 `finish()` 先写收件箱、**再**调 `resultReady`——而后者对
 * `delivery: 'conversation'` 的任务会把整个收件箱读空、写进团长会话日志、然后删掉那份 doc，
 * 之后才落终态。成员那一侧在 `wait` 返回后才去读收件箱，读到的必然是空。
 *
 * **这不是竞态，是确定顺序**：每一条跑完的成员任务都丢结论。屏幕上写的却是
 * 「没有交回结论。请确认它在本机可以正常启动并已完成登录」——把一次成功说成了登录失败。
 * 实测两次：结论 2469 与 2839 字，30–40 毫秒后黑板上写的是它没交回。
 */
import { describe, expect, it, vi } from 'vitest';

import type { DispatchExternalTask } from '@topos/plugin-external-agent';

import { memberTaskRunnerOf } from '@/external-agent-runtime.js';

const REPORT = '已按要求清理工作树，HEAD 仍是 e7439890。';

function managerOf(overrides: Record<string, unknown> = {}) {
  const dispatch = vi.fn(async (_task: DispatchExternalTask) => ({ id: 'task-1' }));
  const manager = {
    dispatch,
    wait: vi.fn(async () => ({
      id: 'task-1',
      status: 'completed',
      result: { locator: 'blob-1', bytes: REPORT.length },
    })),
    /** **产线形态：收件箱已经被团长那条投递读空了。** */
    inbox: vi.fn(async () => []),
    cancel: vi.fn(async () => ({})),
    options: { journal: { text: vi.fn(async () => REPORT) } },
    ...overrides,
  };
  return { manager, dispatch };
}

const request = {
  profile: {
    id: 'a',
    name: 'Claude Code',
    provider: 'claude' as const,
    command: '/opt/bin/claude',
    enabled: true as const,
  },
  text: '干活',
  project: '/ws',
  access: { level: 'workspace-write' as const },
  delivery: 'conversation' as const,
  member: '清理工',
};

describe('成员任务的结论回收', () => {
  it('收件箱被派活方读空时，结论仍然交得回来', async () => {
    const { manager } = managerOf();
    const run = memberTaskRunnerOf(manager as never)('owner', 'ws');

    const outcome = await run({ ...request, signal: new AbortController().signal });

    expect(outcome.status).toBe('completed');
    expect(outcome.text).toBe(REPORT);
  });

  /**
   * **派出去的时候就要说清它是谁派的。** 少了这一格，这条任务在团长的对话面上与一条
   * 「@ 出来的外部 Agent 任务」完全同形，而团长手里正好有 `external_agent_cancel`。
   */
  it('派活时带上「这是成员的执行体」这一格', async () => {
    const { manager, dispatch } = managerOf();
    const run = memberTaskRunnerOf(manager as never)('owner', 'ws');

    await run({ ...request, signal: new AbortController().signal });

    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ origin: 'member', member: '清理工' });
  });

  /** 没跑成时不编一个结论出来——那一格本来就该是空的。 */
  it('没有结果时交回空结论，由上层去判失败', async () => {
    const { manager } = managerOf({
      wait: vi.fn(async () => ({ id: 'task-1', status: 'failed', error: '端点拒绝了这次请求' })),
    });
    const run = memberTaskRunnerOf(manager as never)('owner', 'ws');

    const outcome = await run({ ...request, signal: new AbortController().signal });

    expect(outcome.text).toBe('');
    expect(outcome.error).toBe('端点拒绝了这次请求');
  });
});
