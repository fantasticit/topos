import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ModelTransport, SandboxSelector } from '@topos/core';

import { ToposHost, type RunDriver } from '@/host.js';

export async function tempHome(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'topos-host-'));
}

export async function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: {
    driver?: RunDriver;
    maxConcurrentRuns?: number;
    maxSubprocesses?: number;
    /** 覆盖传输层：验"发给模型的到底是什么"时用它，走的仍是真 `defaultDriver`。 */
    transport?: ModelTransport;
    /** 环境表。**不给即空表**——不能让宿主进程的 `TOPOS_*` 漏进用例。 */
    env?: Readonly<Record<string, string | undefined>>;
    /**
     * 沙箱接缝。**验"沙箱不可用之后会怎样"时用它**：这台机器上沙箱是可用的，
     * 于是那一整条路（工具当场失败 → never-ran → 终止运行）在本机走不到，
     * 而它正是 Windows 用户实测撞上的那一条。
     */
    sandbox?: SandboxSelector;
  } = {},
): Promise<T> {
  const home = await tempHome();
  const host = new ToposHost({
    home,
    /*
     * **`homedir` 指到临时目录，绝不让用例碰真实的 `~`。**
     *
     * 新建工作空间的缺省落点是 `~/topos/<id>`；不隔离的话用例会真的在开发者的
     * 主目录下建出一堆目录。实测踩过两次，第二次留下了二十个空目录。
     */
    homedir: home,
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    env: options.env ?? {},
    ...(options.transport === undefined ? {} : { transport: options.transport }),
    ...(options.driver === undefined ? {} : { driver: options.driver }),
    ...(options.maxConcurrentRuns === undefined
      ? {}
      : { maxConcurrentRuns: options.maxConcurrentRuns }),
    ...(options.maxSubprocesses === undefined ? {} : { maxSubprocesses: options.maxSubprocesses }),
  });
  try {
    return await run(host, home);
  } finally {
    host.dispose();
    await removeWhenQuiet(home);
  }
}

/**
 * 删掉临时家目录，**撞上"还在写"就重试**。
 *
 * run driver 末尾是 `void agent.start(...).finally(...)`——收尾是 fire-and-forget：
 * 用例看到相位回到 `idle` 就返回了，而 `finally` 里对运行索引（`runs/`）的写入
 * 可能还在飞。`rm` 正好插在 readdir 与 rmdir 之间时就是
 * `ENOTEMPTY: rmdir '<home>/runs'`——全仓并行跑覆盖率时撞到过。
 *
 * **这是在给一个真实的缺口打补丁，不是在消一条 flaky**：宿主没有"这次运行彻底
 * 收完了"这个可等待的信号，于是 `shutdownHost` 同样可能与在飞的收尾赛跑。
 * 真正的修法是让宿主握住那个 promise 并转出来（记在
 * `openspec/changes/topos-desktop-runtime-ux/tasks.md` 的已知口子里）。
 */
async function removeWhenQuiet(home: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(home, { recursive: true, force: true });
      return;
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOTEMPTY' || attempt >= 20) {
        throw error;
      }
      // 轮询 tick，不是"睡一觉赌它写完了"：条件是 rm 自己成不成功。
      await new Promise((resolve) => {
        setTimeout(resolve, 25);
      });
    }
  }
}

export const SAMPLE_PROFILE = {
  id: 'p1',
  displayName: 'local',
  baseUrl: 'http://127.0.0.1:9',
  model: 'demo',
  fillUsage: ['cacheWriteTokens'],
};

export async function provisionModel(host: ToposHost): Promise<void> {
  await host.upsertModel(SAMPLE_PROFILE, 'secret-key');
  await host.selectModel('p1');
}

export async function openWorkspace(host: ToposHost, workspaceId = 'w1'): Promise<void> {
  await host.createWorkspace(workspaceId, workspaceId);
  host.selectWorkspace(workspaceId);
}

export function holdDriver(): {
  driver: RunDriver;
  started: string[];
  finish: (sessionId: string) => void;
} {
  const finishers = new Map<string, () => void>();
  const started: string[] = [];
  return {
    started,
    finish: (sessionId) => {
      finishers.get(sessionId)?.();
    },
    driver: async (host, submit) => {
      started.push(submit.sessionId);
      host.runBudget.acquire();
      const runId = `run-${submit.sessionId}-${started.length}`;
      host.journalOf(submit.sessionId, runId);
      host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
      host.emitStatus(submit.sessionId, 'running');
      await new Promise<void>((resolve) => {
        const done = (): void => {
          host.runBudget.release();
          host.emitStatus(submit.sessionId, 'idle');
          resolve();
        };
        finishers.set(submit.sessionId, done);
        host.sessions.bindAbort(submit.sessionId, done);
      });
    },
  };
}
