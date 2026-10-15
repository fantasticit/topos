import type { RunContext } from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginDataScopeKind,
  PluginScopeContext,
  PluginScopeResource,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { createTeamPluginLifecycle } from '@/plugin-lifecycle.js';

const plugin = { id: '@topos/plugin-team', version: '0.0.1', generation: 1 };

function handle(kind: PluginDataScopeKind, id: string): PluginDataScopeHandle {
  return {
    assertActive: () => ({ plugin, kind, id, epoch: 0 }),
    // 团队生命周期不登记失效回调；补齐 node-api 必填端口。
    onInvalidate: () => () => undefined,
  };
}

function context<K extends 'session' | 'run'>(
  kind: K,
  scope: PluginDataScopeHandle,
  parent: PluginDataScopeHandle | undefined,
  run?: RunContext,
): PluginScopeContext<K> {
  return {
    kind,
    scope,
    parent,
    slots: { consumers: () => [] },
    platform: {
      kind,
      capability: <T extends object>(id: string) =>
        (id === 'run.context' && run !== undefined ? { current: () => run } : undefined) as
          T | undefined,
    },
  };
}

function fakeRun(id: string): { readonly run: RunContext; readonly abort: AbortController } {
  const abort = new AbortController();
  return { run: { runId: id, signal: abort.signal } as RunContext, abort };
}

describe('Team plugin lifecycle', () => {
  it('session 持有唯一名册，run 只租用；run 中止与 session 关闭均会回收成员', async () => {
    const lifecycle = createTeamPluginLifecycle();
    const sessionHandle = handle('session', 's');
    const session = (await lifecycle.contribution.openSession?.(
      context('session', sessionHandle, handle('workspace', 'w')),
    )) as PluginScopeResource;
    const first = fakeRun('r1');
    const firstScope = (await lifecycle.contribution.openRun?.(
      context('run', handle('run', 'r1'), sessionHandle, first.run),
    )) as PluginScopeResource;
    const members = lifecycle.membersFor(first.run);
    const interrupted = members?.begin({ workId: 'one', member: '撰稿' });

    first.abort.abort('用户停止');
    expect(interrupted?.signal.reason).toBe('所属运行已经中止。');
    await firstScope.close();

    const second = fakeRun('r2');
    const secondScope = (await lifecycle.contribution.openRun?.(
      context('run', handle('run', 'r2'), sessionHandle, second.run),
    )) as PluginScopeResource;
    expect(lifecycle.membersFor(second.run)).toBe(members);
    const closed = members?.begin({ workId: 'two', member: '审阅' });
    await secondScope.close();
    await session.close();
    expect(closed?.signal.reason).toBe('团队会话已经关闭。');
  });
});
