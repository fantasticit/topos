import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { quotaToolResult } from '@/budget.js';
import { classifyToolFailure, countsAgainstBudget, isFatalFailure } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';
import { artifactLibraryFor } from '@topos/plugin-artifact';

describe('工作区资产隔离', () => {
  it('切换工作区后技能列表不含上一工作区的资产', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('wa', 'A');
      await host.createWorkspace('wb', 'B');
      host.selectWorkspace('wa');
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-skill.write',
        params: { name: 'alpha', body: '# A' },
      });
      host.selectWorkspace('wb');
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-skill.list',
      });
      host.selectWorkspace('wa');
      const again = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: '@topos/plugin-skill.list',
      });

      /*
       * 断的是**隔离**：`wa` 里写的技能不许串到 `wb` 去。
       *
       * 从前写的是 `result: []` 与 `result: ['alpha']`——那借的是"工作区里恰好只有
       * 自己写的那些"这个巧合。技能改成三层叠加（包自带 → 用户级 → 工作区）之后
       * 那个巧合没了，但要守的东西一个字没变。
       */
      expect(namesOf(listed)).not.toContain('alpha');
      expect(namesOf(listed)).toContain('research');
      expect(namesOf(again)).toContain('alpha');
    });
  });
});

/** 取一次 `skill.list` 回复里的名字。清单是 `{name, description?}`，不再是纯名字。 */
function namesOf(reply: unknown): readonly string[] {
  const rows = (reply as { result?: readonly { name?: string }[] }).result ?? [];
  return rows.map((row) => row.name ?? '');
}

describe('资料库契约', () => {
  it('library.explain 对已清理 vs 从未存在给出两种结局；retrieve 契约无 URL 字段', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const missing = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-artifact.explain',
        params: { id: 'never-id' },
      });
      expect(missing).toMatchObject({ result: { lookup: { kind: 'missing' } } });
      const workspace = await host.workspaceOf('w1');
      const origin = { sessionId: 's1', runId: 'r1', via: 'publish' as const };
      await artifactLibraryFor(workspace).publish({
        name: 'keep.bin',
        origin,
        content: new Uint8Array([1, 2, 3]),
      });
      const artifact = await artifactLibraryFor(workspace).publish({
        name: 'old.bin',
        origin,
        content: new Uint8Array([9, 9, 9]),
      });
      await artifactLibraryFor(workspace).sweep({
        now: Date.now() + 10,
        policy: { maxAgeMs: 1, supersededMaxAgeMs: 1, maxCount: 1, maxBytes: 4 },
      });
      const cleaned = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-artifact.explain',
        params: { id: artifact.id },
      });
      expect(cleaned).toMatchObject({ result: { lookup: { kind: 'cleaned' } } });
      const retrieve = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: '@topos/plugin-artifact.retrieve',
        params: { id: artifact.id },
      });
      expect(retrieve).toMatchObject({ error: { data: { code: 'LIBRARY_CLEANED' } } });
    });
  });
});

describe('写锁与预算闸门', () => {
  it('两会话同时 Write 同一 realpath，后者得文件正忙且不计失败预算、不终止', async () => {
    const { createWriteLockMap, decideWriteLock } = await import('@/write-lock.js');
    const locks = createWriteLockMap();
    const first = decideWriteLock({
      toolName: 'Write',
      sessionId: 'a',
      realpath: '/var/tmp/topos-write-lock',
      locks,
    });
    const second = decideWriteLock({
      toolName: 'Write',
      sessionId: 'b',
      realpath: '/var/tmp/topos-write-lock',
      locks,
    });
    const read = decideWriteLock({
      toolName: 'Read',
      sessionId: 'b',
      realpath: '/var/tmp/topos-write-lock',
      locks,
    });
    expect(first).toEqual({ kind: 'proceed' });
    expect(read).toEqual({ kind: 'proceed' });
    if (second.kind !== 'substitute') {
      throw new Error('expected substitute');
    }
    const failure = classifyToolFailure(second.result);
    expect([isFatalFailure(failure), countsAgainstBudget(failure), second.result.code]).toEqual([
      false,
      false,
      'invalid-input',
    ]);
  });

  it('run 数打满时新会话进入 queued，不丢输入', async () => {
    const started: string[] = [];
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');
        host.runBudget.acquire();
        const queued = await host.submit('s2', 'keep-me', 'read-only');
        // 队列里存的是**整份提交**（`QueuedInput`）：那一句本身，连同这一次的档位
        // 与档案——放行它的是宿主，而那一侧没有"上一轮"可以照抄。
        expect([
          queued.phase,
          host.sessions.require('s2').inputQueue.map((one) => [one.text, one.sandboxMode]),
          started,
        ]).toEqual(['queued', [['keep-me', 'read-only']], []]);
      },
      {
        maxConcurrentRuns: 1,
        driver: async (_host, submit) => {
          started.push(submit.sessionId);
        },
      },
    );
  });

  it('子进程打满时工具返回可恢复结果，run 不被标成从未执行终止', async () => {
    const result = quotaToolResult();
    const failure = classifyToolFailure(result);
    expect([isFatalFailure(failure), countsAgainstBudget(failure)]).toEqual([false, false]);
  });
});
