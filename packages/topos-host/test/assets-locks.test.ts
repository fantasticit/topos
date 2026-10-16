import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import { quotaToolResult } from '@/budget.js';
import { classifyToolFailure, countsAgainstBudget, isFatalFailure } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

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
    // 回执只写发生了什么与下一步：不带内部词，不用第三人称称呼读它的那一方。
    // 事实源（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`）+ 本条追加。
    const forbidden = [...INTERNAL_JARGON_WORDS, '模型', '预算'];
    expect(forbidden.filter((word) => result.output.includes(word))).toEqual([]);
  });
});
