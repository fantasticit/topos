/**
 * **点名执行引擎的一句：收齐已启用插件为它贡献的上下文。**
 *
 * 平台不认识任何贡献者，只按 `session-context` 贡献种类问一遍；每个贡献者限时限量，失败的那一份
 * 不带、经 `onPluginNotice`（缺省 stderr）记一行只含插件身份与原因的诊断，这一句照常交出。
 * 辅助模型端口与主循环同一份来源（模型文档 + 已认领的槽），按贡献者自己声明的槽裁剪。
 * 分发闸在插件运行时：收齐的片段只随引擎选择交给拥有者。
 */
import { createAuxiliaryModelBindingAccess } from '@topos/plugin-node-api';
import type { PluginSessionContextFragment } from '@topos/plugin-node-api';
import {
  collectPluginSessionContext,
  materializePluginModelBindingSlots,
  sessionContextDroppedLogLine,
} from '@topos/plugin-runtime';

import { auxiliaryModelTransport } from './auxiliary-model-transport.js';
import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';

export async function sessionContextOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  text: string,
): Promise<readonly PluginSessionContextFragment[]> {
  const registry = host.pluginContributions;
  if (registry === undefined || registry.list('session-context').length === 0) {
    return [];
  }
  const enabledPluginIds = await enabledPluginIdsOf(host);
  const auxiliaryModels = createAuxiliaryModelBindingAccess(
    await readModelDoc(host.process.docs),
    auxiliaryModelTransport,
    materializePluginModelBindingSlots(registry, enabledPluginIds).ownerBound,
  );
  const notice =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  return collectPluginSessionContext(
    registry,
    { workspace: await host.workspaceOf(workspaceId), sessionId, text },
    {
      enabledPluginIds,
      auxiliaryModels,
      onDropped: (dropped) => notice(sessionContextDroppedLogLine(dropped)),
    },
  );
}
