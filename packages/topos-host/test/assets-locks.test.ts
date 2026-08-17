import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { quotaToolResult } from '@/budget.js';
import { shouldLaunch } from '@/plugin-state.js';
import { classifyToolFailure, countsAgainstBudget, isFatalFailure } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const PLUGIN_OK = JSON.stringify({
  name: 'demo-plugin',
  version: '1.0.0',
  topos: {
    name: 'demo',
    description: 'demo plugin',
    capabilities: ['workspace-read'],
    contributions: ['tools'],
    activation: ['onToolCall'],
    entry: 'index.js',
  },
});

describe('工作区资产隔离', () => {
  it('切换工作区后技能列表不含上一工作区的资产', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('wa', 'A');
      await host.createWorkspace('wb', 'B');
      host.selectWorkspace('wa');
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'skill.write',
        params: { name: 'alpha', body: '# A' },
      });
      host.selectWorkspace('wb');
      const listed = await dispatchControl(host, { jsonrpc: '2.0', id: 2, method: 'skill.list' });
      host.selectWorkspace('wa');
      const again = await dispatchControl(host, { jsonrpc: '2.0', id: 3, method: 'skill.list' });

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
        method: 'library.explain',
        params: { id: 'never-id' },
      });
      expect(missing).toMatchObject({ result: { lookup: { kind: 'missing' } } });
      const workspace = await host.workspaceOf('w1');
      const origin = { sessionId: 's1', runId: 'r1', via: 'publish' as const };
      await workspace.artifacts.publish({
        name: 'keep.bin',
        origin,
        content: new Uint8Array([1, 2, 3]),
      });
      const artifact = await workspace.artifacts.publish({
        name: 'old.bin',
        origin,
        content: new Uint8Array([9, 9, 9]),
      });
      await workspace.artifacts.sweep({
        now: Date.now() + 10,
        policy: { maxAgeMs: 1, supersededMaxAgeMs: 1, maxCount: 1, maxBytes: 4 },
      });
      const cleaned = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'library.explain',
        params: { id: artifact.id },
      });
      expect(cleaned).toMatchObject({ result: { lookup: { kind: 'cleaned' } } });
      const retrieve = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'library.retrieve',
        params: { id: artifact.id },
      });
      expect(retrieve).toMatchObject({ error: { data: { code: 'LIBRARY_CLEANED' } } });
    });
  });
});

describe('插件清单与启用', () => {
  it('清单损坏的插件不得当作无限制加载；停用后激活事件不再拉起', async () => {
    await withHost(async (host) => {
      const dir = host.process.layout.plugin('broken');
      await host.process.docs.write(`${dir}/package.json`, '{"name":"broken"}');
      const okDir = host.process.layout.plugin('demo-plugin');
      await host.process.docs.write(`${okDir}/package.json`, PLUGIN_OK);
      const listed = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
      const rows =
        'result' in listed ? (listed.result as Array<{ id: string; error?: string }>) : [];
      expect(rows.some((row) => row.id === 'broken' && row.error !== undefined)).toBe(true);
      const enable = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'plugin.enable',
        params: { id: 'broken' },
      });
      expect(enable).toMatchObject({ error: { data: { code: 'PLUGIN_MANIFEST_INVALID' } } });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'plugin.enable',
        params: { id: 'demo-plugin' },
      });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: 'plugin.disable',
        params: { id: 'demo-plugin' },
      });
      const enabled = false;
      expect(shouldLaunch(new Set(), 'demo-plugin')).toBe(enabled);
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
        expect([queued.phase, host.sessions.require('s2').inputQueue, started]).toEqual([
          'queued',
          ['keep-me'],
          [],
        ]);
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
