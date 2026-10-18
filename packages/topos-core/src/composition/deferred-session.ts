/**
 * 会话级展开状态（D2）：**从投影后的模型历史推导**，不另存任何状态。
 *
 * 判据：历史里有一次加载工具的 `tool_use`，且配对的 `tool_result` 不是错误 → 它点名的组
 * 已展开（节正文已在历史里，不必再送达），这次运行从第一步起就广告该组的工具。
 *
 * 只读投影而不读原始日志，是这条规则的要害：压缩把那条结果摘掉之后，投影里就没有它了，
 * 于是自动回到未展开——模型看不见的那份说明不算送达过。原始日志里它永远在。
 */
import { createModelRequestAssembler } from '../session/index.js';
import type { ModelMessage, SessionLog } from '../session/index.js';

import { LOAD_CAPABILITY_TOOL_NAME, type DeferralRuntime } from './deferred-tools.js';

function requestedNames(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) {
    return [];
  }
  const names = (input as Record<string, unknown>).names;
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : [];
}

/** 纯函数：给定投影历史与本次激活的组名，返回已展开的那几组。 */
export function expandedGroupsOf(
  messages: readonly ModelMessage[],
  activeKeys: ReadonlySet<string>,
): ReadonlySet<string> {
  const requested = new Map<string, readonly string[]>();
  const expanded = new Set<string>();
  for (const message of messages) {
    for (const block of message.content) {
      if (block.kind === 'tool_use' && block.name === LOAD_CAPABILITY_TOOL_NAME) {
        requested.set(block.callId, requestedNames(block.input));
      } else if (block.kind === 'tool_result' && block.isError !== true) {
        for (const key of requested.get(block.callId) ?? []) {
          if (activeKeys.has(key)) {
            expanded.add(key);
          }
        }
      }
    }
  }
  return expanded;
}

/** 运行开始时把历史里已展开的组交给本次运行的延迟状态。 */
export async function restoreExpansions(
  log: SessionLog,
  runId: string,
  deferral: DeferralRuntime,
): Promise<void> {
  const history = await createModelRequestAssembler({ log, audience: { runId } }).history();
  deferral.restore(
    expandedGroupsOf(history.messages, new Set(deferral.active.map(({ group }) => group.key))),
  );
}
