/**
 * **点名执行引擎的一句：收齐已启用插件为它贡献的上下文。**
 *
 * 平台不认识任何贡献者，只按 `session-context` 贡献种类问一遍；每个贡献者限时限量，失败的那一份
 * 不带、经 `onPluginNotice`（缺省 stderr）记一行只含插件身份与原因的诊断，这一句照常交出。
 * 辅助模型端口与主循环同一份来源（模型文档 + 已认领的槽），按贡献者自己声明的槽裁剪。
 * 分发闸在插件运行时：收齐的片段只随引擎选择交给拥有者。
 *
 * 排在插件贡献之前的是平台自己的一份：这条会话冻结的个性化默认偏好（默认指令与回答语言，X3）。
 * 正文与主模型提示词变量 `userTaskPreferences` 是同一个函数生成的同一份文字，偏好为空时不带；
 * 冻结与主模型那条路共用 `freezeInputPreferences`，首句就按此刻的偏好冻结，之后各轮读同一份快照。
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
import { freezeInputPreferences } from './task-preferences-snapshot.js';
import { taskPreferenceText } from './task-preferences.js';

/** 片段的来源标签只进诊断与插件侧关联，不上屏。 */
const PREFERENCE_CONTEXT_LABEL = '默认偏好';

export async function sessionContextOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  text: string,
): Promise<readonly PluginSessionContextFragment[]> {
  const preferences = taskPreferenceText((await freezeInputPreferences(host, sessionId)).value);
  const contributed = await pluginSessionContextOf(host, workspaceId, sessionId, text);
  return preferences === ''
    ? contributed
    : [{ label: PREFERENCE_CONTEXT_LABEL, text: preferences }, ...contributed];
}

async function pluginSessionContextOf(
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
