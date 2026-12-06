/**
 * 执行互斥的粒度（E4）：同一工作区里的不同引擎会话（不同任务）可以同时执行；同一任务的两次执行
 * 仍然串行——同一任务背后是同一个原生会话（Codex thread / Claude 会话），两次并发续接会相互踩踏。
 *
 * 夹具：内存文档库，`runExclusive` 按键真互斥（与平台跨进程存储同一语义）。判据是「第二个动作
 * 在第一个动作还没结束时是否已经开始」，用一个只由测试放行的闸门制造交错，不靠墙钟。
 */
import type { DocStore } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { createNodeWorkspaceManager } from '@/node/workspace.js';

function memoryDocs(): DocStore {
  const documents = new Map<string, string>();
  const tails = new Map<string, Promise<unknown>>();
  return {
    async read(key) {
      return documents.get(key) ?? null;
    },
    async write(key, value) {
      documents.set(key, value);
    },
    async exists(key) {
      return documents.has(key);
    },
    async delete(key) {
      return documents.delete(key);
    },
    async list(prefix = '') {
      return [...documents.keys()].filter((key) => key.startsWith(prefix));
    },
    runExclusive<T>(key: string, action: () => Promise<T>) {
      const run = (tails.get(key) ?? Promise.resolve()).catch(() => undefined).then(action);
      tails.set(key, run);
      return run;
    },
  };
}

function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

async function overlapped(firstKey: string, secondKey: string): Promise<boolean> {
  const workspace = createNodeWorkspaceManager({ docs: memoryDocs() });
  const signal = new AbortController().signal;
  const firstStarted = gate();
  const release = gate();
  let secondStartedEarly = false;
  let firstDone = false;
  const first = workspace.exclusive(firstKey, signal, async () => {
    firstStarted.open();
    await release.opened;
    firstDone = true;
  });
  await Promise.race([firstStarted.opened, first]);
  const secondStarted = gate();
  const second = workspace.exclusive(secondKey, signal, async () => {
    secondStartedEarly = !firstDone;
    secondStarted.open();
  });
  // 不同任务：第二个应已开始；同一任务：它在排队，放行第一个之后才开始。
  await Promise.race([secondStarted.opened, pollTicks(20)]);
  release.open();
  await Promise.all([first, second]);
  return secondStartedEarly;
}

/** 让出若干轮事件循环（锁的等待方按 50ms 轮询，这里只给足够的微任务与一轮定时）。 */
async function pollTicks(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('执行互斥按任务而不是按工作区', () => {
  it('同一工作区的两个不同任务同时执行', async () => {
    expect(await overlapped('task-a', 'task-b')).toBe(true);
  });

  it('同一任务的两次执行仍然串行', async () => {
    expect(await overlapped('task-a', 'task-a')).toBe(false);
  });
});
