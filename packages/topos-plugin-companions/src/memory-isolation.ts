/**
 * 伙伴会话的记忆隔离核对：只走记忆插件公开的插件间 control（`memory.instances.bound`），不直接
 * 引用记忆插件的包，也不读它的配置口袋。
 *
 * 记忆插件是本插件的可选依赖（清单 `capability.dependencies`，`required: false`）：
 * - 在场：这条会话必须已经绑定到这位伙伴自己的记忆实例（记忆插件按同一份绑定为这次运行切换
 *   实例仓储），否则当场拒绝，不让这次运行带着共享记忆起跑；
 * - 缺席（未安装、已停用，peers 答 `PLUGIN_PEER_UNAVAILABLE`）：这次运行里没有任何记忆注入，
 *   无需隔离，照常运行——这是声明过的降级，不是把核对当作通过；
 * - 拿不到插件间调用端口：无从确认，按失败处理。
 */
import type { PluginPeerAccess } from '@topos/plugin-node-api';

import { fail } from './validation.js';

const MEMORY_PLUGIN = '@topos/plugin-memory';
const OWNER = '@topos/plugin-companions';

export async function assertCompanionMemoryIsolated(
  peers: PluginPeerAccess | undefined,
  target: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly companionId: string;
  },
  signal?: AbortSignal,
): Promise<void> {
  if (peers === undefined) {
    fail('RESOURCE_ISOLATION_UNAVAILABLE', '无法确认独立记忆范围，请重新打开对话后重试。');
  }
  let bound: boolean;
  try {
    const answer = await peers.call<{ readonly bound?: unknown }>(
      MEMORY_PLUGIN,
      'memory.instances.bound',
      {
        workspaceId: target.workspaceId,
        sessionId: target.sessionId,
        scope: { kind: 'instance', owner: OWNER, instanceId: target.companionId },
      },
      signal === undefined ? {} : { signal },
    );
    bound = answer.bound === true;
  } catch (error) {
    if ((error as { code?: string }).code === 'PLUGIN_PEER_UNAVAILABLE') {
      return;
    }
    throw error;
  }
  if (!bound) {
    fail('RESOURCE_ISOLATION_UNAVAILABLE', '独立记忆范围无法确认，请重新打开伙伴对话后重试。');
  }
}
