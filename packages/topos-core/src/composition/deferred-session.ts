/**
 * 会话级展开状态（D2）：**从投影后的模型历史推导**，不另存任何状态。
 *
 * 判据，满足其一即算已展开：
 *
 *  1. 历史里有一次加载工具的 `tool_use`，且配对的 `tool_result` 不是错误——节正文已在历史里；
 *  2. 历史里有一次组内工具的 `tool_use`——加载结果可能已被压缩摘掉，但留着一个指向
 *     未广告工具的调用，模型照着历史再调一次只会撞拒绝。工具留在表上更一致。
 *
 * 只读投影而不读原始日志，是这条规则的要害：压缩把加载结果连同那几次调用一并摘掉之后，
 * 投影里就没有它们了，于是自动回到未展开——模型看不见的那份说明不算送达过。
 */
import { createModelRequestAssembler } from '../session/index.js';
import type { ModelMessage, SessionLog } from '../session/index.js';

import type { DeferralRuntime } from './deferred-runtime.js';
import {
  DEFERRED_FALLBACK_NOTICE_CODE,
  LOAD_CAPABILITY_TOOL_NAME,
  type DeferredGroupFallback,
} from './deferred-tools.js';

function requestedNames(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) {
    return [];
  }
  const names = (input as Record<string, unknown>).names;
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : [];
}

/** 纯函数：给定投影历史与本次激活的组（组名 → 组内工具名），返回已展开的那几组。 */
export function expandedGroupsOf(
  messages: readonly ModelMessage[],
  groups: ReadonlyMap<string, readonly string[]>,
): ReadonlySet<string> {
  const requested = new Map<string, readonly string[]>();
  const expanded = new Set<string>();
  const ownerOf = (tool: string): string | undefined =>
    [...groups].find(([, tools]) => tools.includes(tool))?.[0];
  for (const message of messages) {
    for (const block of message.content) {
      if (block.kind === 'tool_use' && block.name === LOAD_CAPABILITY_TOOL_NAME) {
        requested.set(block.callId, requestedNames(block.input));
      } else if (block.kind === 'tool_use') {
        const owner = ownerOf(block.name);
        if (owner !== undefined) {
          expanded.add(owner);
        }
      } else if (block.kind === 'tool_result' && block.isError !== true) {
        for (const key of requested.get(block.callId) ?? []) {
          if (groups.has(key)) {
            expanded.add(key);
          }
        }
      }
    }
  }
  return expanded;
}

/**
 * 运行开始时把历史里已展开的组交给本次运行的延迟状态，连同上一张工具表的顺序：恢复出来的
 * 组内工具按它排在表尾，新运行首步的表与上一次运行最后一步的表逐项一致（前缀缓存因此还能命中）。
 */
export async function restoreExpansions(
  log: SessionLog,
  runId: string,
  deferral: DeferralRuntime,
): Promise<void> {
  const history = await createModelRequestAssembler({ log, audience: { runId } }).history();
  const records = await log.records();
  let previous: readonly string[] = [];
  for (const record of records) {
    if (record.value.type === 'run.tools') {
      previous = record.value.tools.map((tool) => tool.name);
    }
  }
  deferral.restore(
    expandedGroupsOf(
      history.messages,
      new Map(deferral.active.map(({ group, toolNames }) => [group.key, toolNames])),
    ),
    previous,
  );
}

/**
 * 退回常驻的组留痕：一组一条 `session.notice`（`warn`）。与流式、缓存降级同一条规矩
 * ——降级要留痕；读者是排障的人，不进模型历史。
 */
export async function noteDeferralFallbacks(
  log: SessionLog,
  fallbacks: readonly DeferredGroupFallback[],
): Promise<void> {
  if (fallbacks.length === 0) {
    return;
  }
  await log.append(
    fallbacks.map((fallback) => ({
      type: 'session.notice' as const,
      level: 'warn' as const,
      code: DEFERRED_FALLBACK_NOTICE_CODE,
      message:
        `插件 ${fallback.owner} 的延迟加载组 ${fallback.key} 已退回常驻加载：${fallback.reason}。` +
        '该组的工具与提示词节照常从第一步起可用。',
    })),
  );
}
