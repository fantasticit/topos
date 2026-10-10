/**
 * **召唤提供方停用时，平台统一取消它名下的召唤**（C8-6，design §23.21 偏差 ② 的收口）。
 *
 * 召唤改选平时由提供方自己的 `transition` 收回（例如把会话从别的插件那里要回来）。提供方一旦
 * 停用，它就没有机会再做这件事：此前的后果是被它交出去的会话继续被代管方认领，用户以为
 * 「插件都停了」，每一句却仍然送去那个执行方。这里不靠提供方自觉：
 *
 *  1. 提供方那一代排空、且用户已不再要求启用它（停用 / 撤销；宿主收场时它仍在要求启用之列，
 *     不算）时，平台扫一遍在内存里的会话，召唤指向它的一律取消；
 *  2. 不在内存里的会话（宿主重启后才打开、扫的时候不在表上）在下一次提交认领之前补做一遍。
 *
 * 取消 = 逐个调登记过的代管方 `release`（它解绑、停下在飞的任务）→ 写「不带」→ 留一条
 * 「取消召唤」的留痕。平台不知道代管方做了什么，也不认识任何提供方。
 */
import type { WorkspaceContext } from '@topos/core';
import { EXPERT_PACKAGE_SUMMON_PROVIDER } from '@topos/core/protocol';
import { releasePluginSessionInput } from '@topos/plugin-runtime';
import type { PluginIdentity } from '@topos/plugin-node-api';

import { enabledPluginIdsOf, requestedPluginIdsOf } from './enabled-plugin-set.js';
import type { ToposHost } from './host.js';
import { readSessionSummonState, writeSessionSummon } from './session-summon.js';
import { recordSummon } from './summon-log.js';
import { runSummonExclusive } from './summon.js';

interface Watch {
  sweeping: Promise<void>;
  stopped: boolean;
  unsubscribe: () => void;
}

const watches = new WeakMap<ToposHost, Watch>();

/**
 * 这条会话的召唤是否指向一个已停用的提供方；是就取消（先收回代管方，再落「不带」）。
 * 返回是否取消了。代管方收回失败原样上抛：收不回就不能当作已经收回。
 */
async function orphaned(
  host: ToposHost,
  state: Awaited<ReturnType<typeof readSessionSummonState>>,
): Promise<boolean> {
  const provider = state.summoned?.provider;
  if (provider === undefined || provider === EXPERT_PACKAGE_SUMMON_PROVIDER) {
    return false;
  }
  return !(await requestedPluginIdsOf(host)).has(provider);
}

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

async function sweep(host: ToposHost, plugin: PluginIdentity, watch: Watch): Promise<void> {
  if (watch.stopped || (await requestedPluginIdsOf(host)).has(plugin.id)) {
    return;
  }
  for (const session of host.sessions.list()) {
    if (watch.stopped) {
      return;
    }
    try {
      const workspace = await host.workspaceOf(session.workspaceId);
      const state = await readSessionSummonState(workspace, session.sessionId);
      if (state.summoned?.provider === plugin.id) {
        await cancelOrphanedSummon(host, workspace, session.sessionId);
      }
    } catch (error) {
      // 一条会话收不回不拖累别的会话；它会在下一次提交前再收一遍。
      process.stderr.write(`召唤取消未完成（${session.sessionId}）：${String(error)}\n`);
    }
  }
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
    watch.sweeping = watch.sweeping.then(() => sweep(host, plugin, watch)).catch(() => undefined);
  });
  watches.set(host, watch);
}

/** 宿主收场：退订，排着的扫描在下一条会话之前停下。 */
export function stopSummonProviderDrain(host: ToposHost): void {
  const watch = watches.get(host);
  if (watch !== undefined) {
    watch.stopped = true;
    watch.unsubscribe();
  }
}

/** 等此刻排着的排空扫描做完（提交认领前调：不让一句话抢在收回之前落到代管方手里）。 */
export async function settledSummonSweeps(host: ToposHost): Promise<void> {
  await watches.get(host)?.sweeping;
}
