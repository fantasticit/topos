import { describe, expect, it, vi } from 'vitest';
import { createWorkExecutorRegistry, type StalledWorkDispatch } from '@topos/plugin-work';

import type { SubagentRegistry } from '@/registry.js';
import { SUBAGENT_ASSIGNEE_KIND, subagentAssignee } from '@/types.js';
import {
  createSubagentWorkExecutorProvider,
  subagentWorkExecutorProvider,
} from '@/work-executor.js';

function item(expert = 'researcher', params = subagentAssignee(expert).params) {
  return {
    id: 'child-1',
    title: '调查',
    status: 'in_progress',
    scope: 'session',
    assignee: { kind: 'extension', extKind: SUBAGENT_ASSIGNEE_KIND, params },
    origin: { kind: 'model' },
    lifecycleId: 'life-1',
    attempt: 1,
  } as const;
}

describe('子代理工作项执行体贡献', () => {
  it('拒绝绕过 owner 工具重复启动，空运行取消与回收保持幂等', async () => {
    const handle = subagentWorkExecutorProvider.create({ run: {} as never, config: {} });
    const executor = handle.executors[SUBAGENT_ASSIGNEE_KIND];
    if (executor === undefined) {
      throw new Error('没有贡献子代理执行体');
    }
    const work = item();
    await expect(() => executor.start(work)).toThrow(/subagent_start/u);
    await expect(executor.cancel?.(work, '父项已取消')).resolves.toBeUndefined();
    await expect(handle.dispose()).resolves.toBeUndefined();
  });

  it('只有同 id 且完整 assignee 一致的在飞子代理才算仍在运行或可取消', async () => {
    const run = {} as never;
    const interrupt = vi.fn();
    const registry = {
      isRunning: (candidate: ReturnType<typeof item>) =>
        candidate.id === 'child-1' &&
        candidate.lifecycleId === 'life-1' &&
        candidate.attempt === 1 &&
        candidate.assignee.kind === 'extension' &&
        candidate.assignee.extKind === SUBAGENT_ASSIGNEE_KIND &&
        candidate.assignee.params.expert === 'researcher' &&
        Object.keys(candidate.assignee.params).length === 1,
      interrupt,
    } as unknown as SubagentRegistry;
    const provider = createSubagentWorkExecutorProvider((current) =>
      current === run ? registry : undefined,
    );
    const executor = provider.create({ run, config: {} }).executors[SUBAGENT_ASSIGNEE_KIND];

    expect(executor?.isRunning?.(item())).toBe(true);
    expect(executor?.isRunning?.({ ...item(), attempt: 2 })).toBe(false);
    expect(executor?.isRunning?.({ ...item(), id: 'child-2' })).toBe(false);
    expect(executor?.isRunning?.(item('reviewer'))).toBe(false);
    expect(
      executor?.isRunning?.(item('researcher', { expert: 'researcher', mode: 'legacy' })),
    ).toBe(false);
    expect(
      executor?.isRunning?.({
        ...item(),
        assignee: { kind: 'extension', extKind: 'other', params: { expert: 'researcher' } },
      }),
    ).toBe(false);
    expect(executor?.isRunning?.(item('researcher', { expert: 42 }))).toBe(false);
    await executor?.cancel?.({ ...item(), id: 'child-2' }, '伪造取消');
    await executor?.cancel?.({ ...item(), attempt: 2 }, '旧执行取消');
    await executor?.cancel?.(
      item('researcher', { expert: 'researcher', mode: 'legacy' }),
      '伪造取消',
    );
    expect(interrupt).not.toHaveBeenCalled();
    await executor?.cancel?.(item(), '用户取消');
    expect(interrupt).toHaveBeenCalledWith('child-1', 'parent', '用户取消');
  });

  it('没有活跃运行时让通用派发层得到 stopped 探针', async () => {
    const provider = createSubagentWorkExecutorProvider(() => undefined);
    const executor = provider.create({ run: {} as never, config: {} }).executors[
      SUBAGENT_ASSIGNEE_KIND
    ];
    const stalled: StalledWorkDispatch[] = [];
    const registry = createWorkExecutorRegistry({
      executors: { [SUBAGENT_ASSIGNEE_KIND]: executor },
      onStalled: (problem) => stalled.push(problem),
    });

    await registry.dispatch(item());
    expect(stalled).toHaveLength(1);
    expect(stalled[0]?.kind).toBe('start-failed');
    expect(stalled[0]?.kind === 'start-failed' && stalled[0].probeRunning?.()).toBe(false);
  });
});
