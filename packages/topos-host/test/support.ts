import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { selectModelBinding } from '@topos/core';
import type { ModelTransport, SandboxSelector } from '@topos/core';

import { ToposHost, type HostOptions, type RunDriver } from '@/host.js';
import { readModelDoc, writeModelDoc } from '@/model-doc.js';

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
    /**
     * 在**宿主造出来之前**往数据根里铺东西。
     *
     * 时机是有讲究的，不是随手挑的：宿主的主题目录监视（`desktop-skin-watch.ts`）在
     * 第一个 `onEnvelope` 时才开流（`host.ts` 的 `skinWatch.retain()`），而铺在**那之后**
     * 的字节会被它当成"用户刚放了一份新主题"，150ms 后补一条 `desktop/appearance`
     * 广播——`desktop-theme-wire.test.ts` 那条 flaky 就是这么来的。
     *
     * 真正的要求只是"赶在第一个 `onEnvelope` 之前"，挂在 `new ToposHost` 之前是因为
     * 那是 `withHost` 唯一控得住、且离开流最远的一个点。
     */
    seed?: (home: string) => void | Promise<void>;
    /** 内核级插件的确认通道。**不给即一个未授信的插件都不加载**（拒绝是默认）。 */
    pluginTrust?: HostOptions['pluginTrust'];
    /** 插件加载留痕的去处。不给即写 `stderr`。 */
    onPluginNotice?: HostOptions['onPluginNotice'];
  } = {},
): Promise<T> {
  const home = await tempHome();
  await options.seed?.(home);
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
    ...(options.pluginTrust === undefined ? {} : { pluginTrust: options.pluginTrust }),
    ...(options.onPluginNotice === undefined ? {} : { onPluginNotice: options.onPluginNotice }),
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

/**
 * 把一个模型档案指派给某一块能力（`ModelProfileDoc.bindings` 那一格）。
 *
 * 走 core 的 `selectModelBinding` 而不是直接改文档：**"指向一个不存在的档案不成立"
 * 这条判定只有一处**，用例绕过它就等于在测一条产线上不存在的路。
 */
export async function assignModel(
  host: ToposHost,
  key: string,
  profileId: string | null,
): Promise<void> {
  const next = selectModelBinding(await readModelDoc(host.process.docs), key, profileId);
  if (next === null) {
    throw new Error(`模型档案 ${String(profileId)} 不存在，指派不成立`);
  }
  await writeModelDoc(host.process.docs, next);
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
