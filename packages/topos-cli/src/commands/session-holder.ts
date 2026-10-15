/**
 * **会话归属事实在命令行这一侧的两半**（与桌面宿主同一份判据，core `sessionHolderOf`）。
 *
 * 1. 插件命令经通用会话宿主跑一轮时，命令行把命令所属插件写成这条会话的归属——
 *    桌面宿主以后打开它，读到的是同一份事实；
 * 2. `topos run --session <id>` 续用一条已归属的会话时一律拒绝：主模型这条路不接插件的
 *    会话。归属插件缺席给「已停用」提示，在场则指向插件自己的命令。
 */
import {
  openSessionLog,
  sessionHolderNotice,
  type SessionHolderStanding,
  sessionHolderEvent,
  sessionHolderOf,
  type ProcessContext,
} from '@topos/core';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import type { EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';

export const SESSION_HOLDER_PRESENT_MESSAGE =
  '此会话由插件处理，不能用 topos run 继续。请改用提供该会话的插件命令继续（topos --help 末尾列出了当前可用的插件命令）。';

/** 插件命令的一轮开跑前记下归属；已有归属（无论是谁）一律不改写。 */
export async function recordSessionHolder(
  runtime: ProcessContext,
  scope: { readonly userId: string; readonly workspaceId: string; readonly sessionId: string },
  pluginId: string,
): Promise<void> {
  const workspace = await openWorkspace(runtime, {
    userId: scope.userId,
    workspaceId: scope.workspaceId,
    createIfMissing: true,
  });
  try {
    const log = openSessionLog({ store: workspace.events, sessionId: scope.sessionId });
    if (sessionHolderOf(await log.records()) === undefined) {
      await log.append([sessionHolderEvent(pluginId, Date.now())]);
    }
  } finally {
    workspace.dispose();
  }
}

function holderPresent(
  catalog: readonly PluginRuntimeCatalogEntry[] | undefined,
  pluginId: string,
): boolean {
  return (catalog ?? []).some(
    (entry) =>
      entry.manifest.id === pluginId && (entry.state === 'active' || entry.state === 'degraded'),
  );
}

/** 归属插件在本次目录里的处境：在目录里给显示名（拿不到即缺席），不在即 `absent`。 */
function holderStanding(
  catalog: readonly PluginRuntimeCatalogEntry[] | undefined,
  pluginId: string,
): SessionHolderStanding {
  const entry = (catalog ?? []).find((one) => one.manifest.id === pluginId);
  return entry === undefined
    ? { kind: 'absent' }
    : { kind: 'disabled', title: entry.manifest.capability.title };
}

/** 三段式压成一行：命令行没有卡片，标题与正文以冒号相接。 */
export function sessionHolderRefusalLine(standing: SessionHolderStanding): string {
  const notice = sessionHolderNotice(standing);
  return `${notice.title}：${notice.body}`;
}

/** 这条会话能不能交主模型续用；不能就返回给用户的那句话。读不到会话按普通新会话处理。 */
export async function heldSessionRefusal(
  sessionId: string,
  deps: {
    readonly env: EnvTable;
    readonly homedir?: string | undefined;
    readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[] | undefined;
  },
): Promise<string | undefined> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const settings = await resolveSettings(runtime, deps.env);
    let holder: string | undefined;
    try {
      const workspace = await openWorkspace(runtime, {
        userId: settings.userId,
        workspaceId: settings.workspaceId,
        createIfMissing: false,
      });
      try {
        holder = sessionHolderOf(
          await openSessionLog({ store: workspace.events, sessionId }).records(),
        );
      } finally {
        workspace.dispose();
      }
    } catch {
      return undefined;
    }
    if (holder === undefined) {
      return undefined;
    }
    return holderPresent(deps.pluginCatalog, holder)
      ? SESSION_HOLDER_PRESENT_MESSAGE
      : sessionHolderRefusalLine(holderStanding(deps.pluginCatalog, holder));
  } finally {
    runtime.dispose();
  }
}
