import type { ExpertName } from '@topos/core';
import type { ExtensionAssignee, WorkAssignee } from '@topos/plugin-work';

/**
 * 子代理这一支执行者的**派发键**。
 *
 * 这个字符串同时是执行体注册键、`dispatchKeyOf` 的返回值和本包识别持久记录的判据；
 * 分开声明会让三处无声分叉。
 */
export const SUBAGENT_ASSIGNEE_KIND = 'topos.subagent';

/**
 * 构造由本插件拥有的子代理指派信封。
 *
 * 新记录不再写已经撤销的 `mode`；历史记录仍由 `subagentParamsOf` 兼容读取。
 */
export function subagentAssignee(expert: ExpertName): ExtensionAssignee {
  return { kind: 'extension', extKind: SUBAGENT_ASSIGNEE_KIND, params: { expert } };
}

/**
 * 读取本插件的指派参数。认不出时返回 `undefined`，额外字段保留以兼容已持久化记录。
 */
export function subagentParamsOf(
  assignee: WorkAssignee,
): { readonly expert: ExpertName } | undefined {
  if (assignee.kind !== 'extension' || assignee.extKind !== SUBAGENT_ASSIGNEE_KIND) {
    return undefined;
  }
  const expert = assignee.params.expert;
  return typeof expert === 'string' ? { expert } : undefined;
}
