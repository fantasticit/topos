import { SUBAGENT_PLUGIN_ID } from '@topos/plugin-subagent/session-id';

import { type SubagentLogPort } from '@/features/conversation/model/index.js';
import { readSessionReplay } from '@/features/diagnostics/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 装配这个入口，**没连上后台服务、或者还没有当前会话时整个不给**。
 *
 * 与 `contextUsageLoader` 同一条形状与同一条理由：给一个点了没反应的入口，比不摆那个
 * 入口糟得多。形状是一个可展开的对象，好让组合根那一侧只占一行。
 */
export function subagentLogPortOf(
  bridge: HostBridge | undefined,
  workspaceId: string,
  sessionId: string | null,
): { readonly subagentLog?: SubagentLogPort } {
  if (bridge === undefined || sessionId === null) {
    return {};
  }
  return {
    subagentLog: {
      parentSessionId: sessionId,
      /*
       * **带上工作区**，与 `run.inspect` / `session.replay` 的其它调用点一字不差的理由：
       * 宿主那边确实记着一个"当前工作区"，但靠它推断等于把顺序当成状态——用户快速切
       * 两下，这一问可能落在另一个工作区上，而回来的是一句"没有这条会话"。
       */
      load: (childSessionId: string) =>
        readSessionReplay(bridge, {
          sessionId: childSessionId,
          workspaceId,
          // 执行记录入口：声明父会话与所属插件，由宿主核对（design §23.10）。
          derivedFrom: { parentSessionId: sessionId, ownerPluginId: SUBAGENT_PLUGIN_ID },
        }),
    },
  };
}
