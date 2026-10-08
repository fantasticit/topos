import { waitForAuditCleanup } from '@/../test/setup-audit-cleanup.js';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { selectModelBinding } from '@topos/core';
import type { ModelTransport, SandboxSelector } from '@topos/core';
import {
  DEFAULT_OUTPUT_DIRNAME,
  artifactLibraryFor,
  type ArtifactVia,
} from '@topos/plugin-artifact';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { ToposHost, type HostOptions, type RunDriver } from '@/host.js';
import { mutateModelDoc } from '@/model-doc.js';
import { installPluginCatalog, type PluginActivationControl } from '@/plugin-catalog-rpc.js';
import {
  installHostProcessPolicy,
  type HostProcessPolicyOptions,
} from '@/host-process-policy-wire.js';
import { drainAfterRun } from '@/run-queue.js';
import { singleInstancePort } from '@/single-instance.js';

import { TEST_PLUGIN_CATALOG } from './capability-fixture.js';

/**
 * 换几次临时目录名就放弃。**必须有上限**：端口被占是一个可能持续存在的外部事实
 * （另一个程序常驻在那个端口上），无上限的循环会把"这台机器上有东西占着"变成一次
 * 永远不返回的挂起，而那比失败难查得多。
 *
 * 12 次是按"占用率一成也几乎必中"取的：占用率 p 时连着 12 次全撞的概率是 p¹²，
 * p = 0.1 时是 10⁻¹²。真的连撞 12 次，说明这台机器上的占用率高到不是运气问题，
 * 那时该看到的是下面那句点名说出端口的失败，不是一个转不完的循环。
 */
const HOME_PORT_ATTEMPTS = 12;

/**
 * 这个端口当下绑得上吗。**判据与产品那一行完全相同**——`listen('127.0.0.1', port)`
 * 成不成功，不是"连过去有没有人应答"。
 *
 * 两者不等价：连不上只说明没有人在 `accept`，而 `bind` 还会被同端口上别的监听方
 * （别的地址族、别的协议栈状态）挡下。夹具要预判的正是产品那一次 `bind`，用别的
 * 判据就会放过一部分真的会失败的端口。
 */
function lockPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => {
      resolve(false);
    });
    probe.listen(port, '127.0.0.1', () => {
      // 关完再返回：探针自己占着的那一下不能让调用方看成"被别人占着"。
      probe.close(() => {
        resolve(true);
      });
    });
  });
}

/**
 * 一个临时数据根，**且它推导出的锁端口当下没被占**。
 *
 * ## 为什么夹具要管这件事
 *
 * 锁端口是 `hash(数据根路径)` 落进 10000–32767（22768 个，见 `single-instance.ts`）。
 * 随机取名的临时目录于是每次都在这 22768 个格子里掷一次骰子，而这台机器上那段区间
 * 从来不是空的：本仓自己的用例进程、开发时跑着的 vite、别的应用，都可能正占着某一个。
 * 撞上的现象是**一次与被测的事情毫无关系的红**——产品会 fail-closed 并点名说出两个
 * 数据根，那句话完全正确，红的却是一条在测别的东西的用例。
 *
 * **坏的是"随手取一个目录名就用"，不是产品。** 特别地，产品那边**不许**加"撞了就换
 * 下一个端口"的退让：两个抢同一个数据根的进程会因此落到不同端口上各自绑成功，
 * 互斥直接被抵消掉（`single-instance.ts` 的注释里写着这条）。夹具换的是**数据根**，
 * 换完两个进程仍然各算各的、算出同一个数——那条推导一个字都没动。
 *
 * ## 这一手压低概率，但**不消除**
 *
 * 检查与真正 `bind` 之间隔着一个窗口：探针关掉端口之后、用例把这个数据根交给
 * `acquireSingleInstance` 之前，别人仍可能绑上去。它把"取名那一刻就已经被占着"这一整类
 * 消掉了，剩下的只有那个窗口——量级从"每次取名都掷一次 22768 分之 N 的骰子"降到
 * "两次取名恰好同号、且第二次的检查插在第一次的 bind 之前"。
 */
export async function tempHome(): Promise<string> {
  const rejected: number[] = [];
  for (let attempt = 0; attempt < HOME_PORT_ATTEMPTS; attempt += 1) {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-host-'));
    const port = singleInstancePort(home);
    if (await lockPortFree(port)) {
      return home;
    }
    rejected.push(port);
    await rm(home, { recursive: true, force: true });
  }
  throw new Error(
    `连着 ${String(HOME_PORT_ATTEMPTS)} 个临时数据根推导出的锁端口都被占着（${rejected.join('、')}）。` +
      '这台机器上 10000–32767 这段里占用率高得不像运气问题——先查有没有上一轮用例漏下的进程还握着那些端口。',
  );
}

export async function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: {
    driver?: RunDriver;
    maxConcurrentRuns?: number;
    maxSubprocesses?: number;
    /** 组合根持有的长进程监督器；插件后台服务 Wire 可注入确定性实现。 */
    processSupervisor?: HostOptions['processSupervisor'];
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
     * 时机是有讲究的，不是随手挑的：插件后台服务在第一个 `onEnvelope` 时才取得客户端
     * 占用并开流，而铺在**那之后**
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
    /** 组合根 catalog 的通用贡献表；Wire 用例用它证明宿主不依赖具体插件包。 */
    pluginContributions?: HostOptions['pluginContributions'];
    /** 组合根已经校验过的通用插件目录。 */
    pluginCatalog?: readonly PluginRuntimeCatalogEntry[];
    /** 组合根持有的插件 generation 控制器。 */
    pluginActivationControl?: PluginActivationControl;
    /** 组合根声明式进程策略；测试必须显式安装，缺省仍是拒绝。 */
    processPolicy?: HostProcessPolicyOptions;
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
    ...(options.processSupervisor === undefined
      ? {}
      : { processSupervisor: options.processSupervisor }),
    ...(options.transport === undefined ? {} : { transport: options.transport }),
    ...(options.driver === undefined ? {} : { driver: options.driver }),
    ...(options.maxConcurrentRuns === undefined
      ? {}
      : { maxConcurrentRuns: options.maxConcurrentRuns }),
    ...(options.maxSubprocesses === undefined ? {} : { maxSubprocesses: options.maxSubprocesses }),
    ...(options.pluginTrust === undefined ? {} : { pluginTrust: options.pluginTrust }),
    ...(options.onPluginNotice === undefined ? {} : { onPluginNotice: options.onPluginNotice }),
    ...(options.pluginContributions === undefined
      ? {}
      : { pluginContributions: options.pluginContributions }),
    deferPluginBackgroundServices: true,
  });
  if (options.processPolicy !== undefined) {
    installHostProcessPolicy(host, options.processPolicy);
  }
  installPluginCatalog(
    host,
    options.pluginCatalog ?? TEST_PLUGIN_CATALOG,
    options.pluginActivationControl,
  );
  host.startPluginBackgroundServices();
  try {
    return await run(host, home);
  } finally {
    await disposeTestHost(host, home);
  }
}

/** 等宿主启动审计写入结束后再释放临时目录，失败也必须收场。 */
export async function disposeTestHost(host: ToposHost, home: string): Promise<void> {
  try {
    await waitForAuditCleanup();
  } finally {
    await host.closePluginBackgroundServices();
    await host.dispose();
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
  await mutateModelDoc(host.process.docs, (doc) => {
    const next = selectModelBinding(doc, key, profileId);
    if (next === null) {
      throw new Error(`模型档案 ${String(profileId)} 不存在，指派不成立`);
    }
    return { doc: next, result: undefined };
  });
}

export async function openWorkspace(host: ToposHost, workspaceId = 'w1'): Promise<void> {
  await host.createWorkspace(workspaceId, workspaceId);
  host.selectWorkspace(workspaceId);
}

/**
 * 发布一件产物：**内容进资料库，同时落进交付目录**。
 *
 * 两步都做才是产线的形态——`artifact_publish` 自己把内容写进 `out/<name>`
 * （`tools/artifact-write.ts` 的 `landArtifactFile`），收录那一路则本来就是从
 * `out/` 里扫进来的。
 *
 * **只进库不落盘的夹具会得到一张空表**：列举现在滤掉交付目录里已经没有的那些
 * （Artifact 插件控制面的列举规则），而那种夹具测的往往是别的东西（RPC 形状、
 * 跨空间的出处），于是失败信息指向的地方与真正的原因毫无关系。
 *
 * 返回产物标识与那个交付文件的路径：要验"删掉之后会怎样"的用例得先知道删哪个。
 */
export async function publishDelivered(
  host: ToposHost,
  workspaceId: string,
  name: string,
  options: {
    readonly content?: Uint8Array;
    readonly mediaType?: string;
    readonly via?: ArtifactVia;
  } = {},
): Promise<{ readonly id: string; readonly file: string }> {
  const workspace = await host.workspaceOf(workspaceId);
  const content = options.content ?? new TextEncoder().encode(`${name} 的内容`);
  const published = await artifactLibraryFor(workspace).publish({
    name,
    content,
    mediaType: options.mediaType ?? 'text/plain',
    origin: { sessionId: 's1', runId: 'r1', via: options.via ?? 'publish' },
  });
  const file = path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return { id: published.id, file };
}

/**
 * 同上，但**指定是哪条会话产出的**。
 *
 * `publishDelivered` 把 `sessionId` 写死成 `s1`，那对"这件产物在不在库里"够用；
 * 而按会话筛选那一档，判据恰恰是这一位不同。
 */
export async function publishFromSession(
  host: ToposHost,
  workspaceId: string,
  name: string,
  sessionId: string,
): Promise<string> {
  const workspace = await host.workspaceOf(workspaceId);
  const content = new TextEncoder().encode(`${name} 的内容`);
  const published = await artifactLibraryFor(workspace).publish({
    name,
    content,
    mediaType: 'text/plain',
    origin: { sessionId, runId: 'r1', via: 'publish' },
  });
  const file = path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return published.id;
}

/**
 * 把一串信封里的帧**摊平**成一个数组，`frame` 与 `frames` 两档都认。
 *
 * 装帧的信封有两种（后者是批量，见 `types.ts` 的 `frames` 档），而绝大多数用例问的是
 * **补了哪些帧**，不是"用几条信封补的"。按 `envelope.frame` 单数去读，等于把投递粒度
 * 抄进判据——粒度一变这些用例就红，而它们要守的东西一个字都没变。
 *
 * 真的要断言粒度的那几条（`history-replay.test.ts`）自己去看信封类型，不走这里。
 */
export function framesIn(seen: readonly unknown[]): readonly Record<string, unknown>[] {
  return seen.flatMap((envelope) => {
    const one = envelope as { type?: string; frame?: unknown; frames?: readonly unknown[] };
    if (one.type === 'frames') {
      return (one.frames ?? []) as Record<string, unknown>[];
    }
    return one.type === 'frame' && one.frame !== undefined
      ? [one.frame as Record<string, unknown>]
      : [];
  });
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
      host.runBudget.acquire(submit.budgetLease);
      const runId = `run-${submit.sessionId}-${started.length}`;
      host.journalOf(submit.sessionId, runId);
      host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
      host.emitStatus(submit.sessionId, 'running');
      await new Promise<void>((resolve) => {
        const done = (): void => {
          host.runBudget.release(submit.budgetLease);
          host.emitStatus(submit.sessionId, 'idle');
          resolve();
        };
        finishers.set(submit.sessionId, done);
        host.sessions.bindAbort(submit.sessionId, done);
      });
    },
  };
}

/**
 * **收尾复刻产线次序**的替身 driver：还预算 → 落 `idle` → 把队里剩下的交给泵。
 *
 * 与 {@link holdDriver} 的差别只有最后那一步，而那一步是本仓踩过的坑：产线收尾
 * （`run-driver.ts` 的 `finally`）会调 `drainAfterRun`，而 `holdDriver` 不调——于是
 * 凡是要验「一轮结束之后队里那些话怎么接上」的用例，用 `holdDriver` 都会得到一个
 * 永远不动的队列，而那与产线无关。
 *
 * **仍有一处刻意没复刻**：产线 `defaultDriver` 在装配完就返回（真正的运行是
 * `startPreparedAgent` 里 `void agent.start(...)`），于是 `dispatching` 在运行还跑着
 * 时就被摘掉了；这里把 driver 的 promise 挂到 `finish()` 为止，`dispatching` 整轮为真。
 */
export interface DrainingDriver {
  driver: RunDriver;
  /** 真的交给 driver 跑起来的那几句话，按先后。 */
  started: string[];
  finish: (sessionId: string) => void;
  /** 让当前这一轮弹一次审批卡：相位落 `needs-input` 并停在那儿。 */
  park: (sessionId: string) => void;
  /** 同时挂着的运行数的历史最大值。 */
  peak: () => number;
}

export function drainingDriver(): DrainingDriver {
  const started: string[] = [];
  const finishers = new Map<string, () => void>();
  const parkers = new Map<string, () => void>();
  let live = 0;
  let peak = 0;
  return {
    started,
    peak: () => peak,
    finish: (sessionId) => {
      finishers.get(sessionId)?.();
    },
    park: (sessionId) => {
      parkers.get(sessionId)?.();
    },
    driver: async (host, submit) => {
      started.push(submit.text);
      live += 1;
      peak = Math.max(peak, live);
      host.runBudget.acquire(submit.budgetLease);
      // 产线上这里隔着 `requireModel()` / `workspaceOf()` 两次真实 I/O 才落相位。
      await Promise.resolve();
      const runId = `run-${String(started.length)}`;
      host.journalOf(submit.sessionId, runId);
      host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
      host.emitStatus(submit.sessionId, 'running');
      parkers.set(submit.sessionId, () => {
        // 审批卡与 `ask` 都只播这一下，此后没有任何一处把相位设回 `running`。
        host.emitStatus(submit.sessionId, 'needs-input');
      });
      await new Promise<void>((resolve) => {
        /*
         * **每一轮的收尾只认自己那一次。**
         *
         * `finishers` 按 sessionId 存、开跑时覆盖，于是「这条会话的下一轮还没起来」
         * 时调 `finish(它)`，拿到的是**上一轮**那个已经 resolve 过的闭包。少了这道
         * 闸就会静默重放：`live` 减成负数、`release()` 把别人正占着的格子还掉。
         */
        let settled = false;
        const done = (): void => {
          if (settled) {
            return;
          }
          settled = true;
          live -= 1;
          host.runBudget.release(submit.budgetLease);
          host.emitStatus(submit.sessionId, 'idle');
          drainAfterRun(host, submit.sessionId);
          resolve();
        };
        finishers.set(submit.sessionId, done);
        // 「立即执行」掐的就是它——产线上这一位由 `startRun` 绑。
        host.sessions.bindAbort(submit.sessionId, done);
      });
    },
  };
}

/** 一条队列快照信封（宿主 `QueuedItem` 在用例这一侧的副本）。 */
export interface QueueSnapshotEnvelope {
  readonly type: 'queue';
  readonly sessionId: string;
  readonly items: readonly { readonly id: string; readonly text: string; readonly at: number }[];
}

/**
 * 订上这条会话，收下它此后每一条队列快照。
 *
 * **队列的断言要落在这里，不落在 `sessions.queueOf(...)`。** 内存表改对了而快照没发
 * 出去，界面就停在旧样子且不报错——那正是 `run-queue.ts` 上「每一处动了队列的地方都
 * 要叫一次 `emitQueue`」那段注释在防的东西，而打在内存表上的断言一条都咬不住它
 * （实测：同时删掉五处 `emitQueue`，全量 1215 条一条不红）。
 */
export function queueSink(host: ToposHost, sessionId: string): QueueSnapshotEnvelope[] {
  const seen: QueueSnapshotEnvelope[] = [];
  const listener = (envelope: unknown): void => {
    if (
      typeof envelope === 'object' &&
      envelope !== null &&
      (envelope as { type?: unknown }).type === 'queue'
    ) {
      seen.push(envelope as QueueSnapshotEnvelope);
    }
  };
  host.onEnvelope(listener as never);
  host.attach(listener as never, sessionId, 0);
  return seen;
}

/** 最后一条快照里的文本，按队列顺序。**一条快照都没收到就抛**——那本身就是缺陷。 */
export function queuedTextsOf(sink: readonly QueueSnapshotEnvelope[]): readonly string[] {
  const last = sink[sink.length - 1];
  if (last === undefined) {
    throw new Error('一条队列快照都没收到');
  }
  return last.items.map((item) => item.text);
}
