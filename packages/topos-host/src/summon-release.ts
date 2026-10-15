/**
 * **召唤提供方不在运行时，平台统一取消它名下的召唤**（C8-6，design §23.21 偏差 ② 的收口）。
 *
 * 召唤改选平时由提供方自己的 `transition` 收回（例如把会话从别的插件那里要回来）。提供方一旦
 * 不在运行（停用、撤销、排空、加载失败、降级到不可用），它就没有机会再做这件事：此前的后果是
 * 被它交出去的会话继续被代管方认领，用户以为「插件都停了」，每一句却仍然送去那个执行方。
 * 这里不靠提供方自觉。判据只有一个——**提供方此刻不在运行**（与召唤、装配判「提供方不在运行」
 * 同一个函数，`pluginSummonProviderRunning`）。三个触发点：
 *
 *  1. 提供方那一代排空时，扫一遍内存里的会话；
 *  2. 宿主启动、插件启用集合兑现之后，扫一遍盘上各工作区的会话（加载失败的提供方不会排空，
 *     而宿主重启后恢复的代管任务可能还在跑）；
 *  3. 每一次提交认领之前，对这一条会话再判一次（扫描漏掉的、扫描还没轮到的）。
 *
 * **宿主正常收场不算**：收场时每一代插件都要排空，但那是进程退出，不是插件失败。收场的第一步
 * （`closePluginBackgroundServices`）先停掉这里的监听，之后的排空一律不理。
 *
 * 取消 = 逐个调登记过的代管方 `release`（它解绑、停下在飞的任务）→ 写「不带」→ 留一条
 * 「取消召唤」的留痕。平台不知道代管方做了什么，也不认识任何提供方。
 */
import { listSessionEntries, type WorkspaceContext } from '@topos/core';
import { EXPERT_PACKAGE_SUMMON_PROVIDER } from '@topos/core/protocol';
import { pluginSummonProviderRunning, releasePluginSessionInput } from '@topos/plugin-runtime';
import type { PluginIdentity } from '@topos/plugin-node-api';

import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import type { ToposHost } from './host.js';
import { readSessionSummonState, writeSessionSummon } from './session-summon.js';
import { recordSummon } from './summon-log.js';
import { runSummonExclusive } from './summon.js';
import { listVisibleWorkspaces } from './workspace-registry.js';

interface Watch {
  sweeping: Promise<void>;
  stopped: boolean;
  unsubscribe: () => void;
}

const watches = new WeakMap<ToposHost, Watch>();

type SummonState = Awaited<ReturnType<typeof readSessionSummonState>>;

/** 召唤指向的提供方此刻不在运行（专家包是平台自己的来源，永远在）。 */
async function orphaned(host: ToposHost, state: SummonState): Promise<boolean> {
  const provider = state.summoned?.provider;
  if (provider === undefined || provider === EXPERT_PACKAGE_SUMMON_PROVIDER) {
    return false;
  }
  return !pluginSummonProviderRunning(
    host.pluginContributions,
    provider,
    await enabledPluginIdsOf(host),
  );
}

/**
 * 这条会话的召唤是否指向一个不在运行的提供方；是就取消（先收回代管方，再落「不带」）。
 * 返回是否取消了。代管方收回失败原样上抛：收不回就不能当作已经收回。
 */
export async function cancelOrphanedSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<boolean> {
  /*
   * 锁外先看一眼：绝大多数提交根本没有要取消的召唤，不该为此去排改选锁（正在改选的会话上，
   * 一句输入本来就由代管方的提交锁串行，不需要再等一把）。锁内再判一次才动手。
   */
  if (!(await orphaned(host, await readSessionSummonState(workspace, sessionId)))) {
    return false;
  }
  return runSummonExclusive(workspace, sessionId, async () => {
    const state = await readSessionSummonState(workspace, sessionId);
    if (!(await orphaned(host, state))) {
      return false;
    }
    const enabled = await enabledPluginIdsOf(host);
    for (const delegate of state.delegates) {
      await releasePluginSessionInput(
        host.pluginContributions,
        delegate,
        {
          session: { sessionId, workspaceId: workspace.workspaceId },
          reason: 'summon-cancelled',
        },
        enabled,
      );
    }
    await writeSessionSummon(workspace, sessionId, undefined);
    await recordSummon(workspace, sessionId, undefined);
    return true;
  });
}

async function cancelQuietly(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<void> {
  try {
    await cancelOrphanedSummon(host, workspace, sessionId);
  } catch (error) {
    // 一条会话收不回不拖累别的会话；它会在下一次提交前再收一遍。
    process.stderr.write(`召唤取消未完成（${sessionId}）：${String(error)}\n`);
  }
}

async function sweepLive(host: ToposHost, plugin: PluginIdentity, watch: Watch): Promise<void> {
  for (const session of host.sessions.list()) {
    if (watch.stopped) {
      return;
    }
    try {
      const workspace = await host.workspaceOf(session.workspaceId);
      const state = await readSessionSummonState(workspace, session.sessionId);
      if (state.summoned?.provider === plugin.id) {
        await cancelQuietly(host, workspace, session.sessionId);
      }
    } catch {
      // 工作区打不开：下一次提交前再判。
    }
  }
}

async function workspacesOf(host: ToposHost): Promise<readonly WorkspaceContext[]> {
  const listed = await listVisibleWorkspaces(host).catch(() => []);
  const opened: WorkspaceContext[] = [];
  for (const one of listed) {
    try {
      opened.push(await host.workspaceOf(one.id));
    } catch {
      // 打不开的工作区跳过；它的会话在下一次提交前再判。
    }
  }
  return opened;
}

async function sweepDisk(host: ToposHost, watch: Watch): Promise<void> {
  for (const workspace of await workspacesOf(host)) {
    for (const entry of await listSessionEntries(workspace).catch(() => [])) {
      if (watch.stopped) {
        return;
      }
      await cancelQuietly(host, workspace, entry.sessionId);
    }
  }
}

function enqueue(watch: Watch, task: () => Promise<void>): void {
  watch.sweeping = watch.sweeping
    .then(() => (watch.stopped ? undefined : task()))
    .catch(() => undefined);
}

/**
 * 盯住插件排空。**排空处理器只排一次扫描就返回**：排空有截止时间，处理器报错会让那一代落成
 * `disabled-with-leaks`（再也启用不了），扫描不能拖住它，也不能让它失败。
 */
export function watchSummonProviderDrain(host: ToposHost): void {
  const registry = host.pluginContributions;
  if (registry === undefined || watches.has(host)) {
    return;
  }
  const watch: Watch = { sweeping: Promise.resolve(), stopped: false, unsubscribe: () => {} };
  watch.unsubscribe = registry.onDrain((plugin) => {
    enqueue(watch, () => sweepLive(host, plugin, watch));
  });
  watches.set(host, watch);
}

/**
 * 宿主启动、插件启用集合兑现之后扫一遍盘上的会话：加载失败的提供方不会排空，只有这一步与
 * 「提交前再判」够得着它。在后台排队，不拖住开放监听。
 */
export function sweepOrphanedSummons(host: ToposHost): void {
  const watch = watches.get(host);
  if (watch !== undefined) {
    enqueue(watch, () => sweepDisk(host, watch));
  }
}

/**
 * 宿主收场（进程退出，不是插件失败）：退订，此后的排空一律不理，排着的扫描在下一条会话之前停下。
 */
export function stopSummonProviderDrain(host: ToposHost): void {
  const watch = watches.get(host);
  if (watch !== undefined) {
    watch.stopped = true;
    watch.unsubscribe();
  }
}

/** 等此刻排着的扫描做完（提交认领前调：不让一句话抢在收回之前落到代管方手里）。 */
export async function settledSummonSweeps(host: ToposHost): Promise<void> {
  await watches.get(host)?.sweeping;
}
