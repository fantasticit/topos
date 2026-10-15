import { type DerivedSessionLogPort } from '@/features/conversation/model/index.js';
import { readSessionReplay } from '@/features/diagnostics/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 装配执行记录入口的回读端口，**没连上后台服务、或者还没有当前会话时整个不给**。
 *
 * 给一个点了没反应的入口，比不摆那个入口糟得多。
 */
export function derivedSessionLogPortOf(
  bridge: HostBridge | undefined,
  workspaceId: string,
  sessionId: string | null,
): DerivedSessionLogPort | undefined {
  if (bridge === undefined || sessionId === null) {
    return undefined;
  }
  return {
    parentSessionId: sessionId,
    /*
     * **带上工作区**，与 `run.inspect` / `session.replay` 的其它调用点同一条理由：靠宿主记着的
     * "当前工作区"推断等于把顺序当成状态——用户快速切两下，这一问可能落在另一个工作区上。
     */
    load: (derivedSessionId, ownerPluginId) =>
      readSessionReplay(bridge, {
        sessionId: derivedSessionId,
        workspaceId,
        // 声明父会话与所属插件，由宿主核对（design §23.10）。
        derivedFrom: { parentSessionId: sessionId, ownerPluginId },
      }),
  };
}
