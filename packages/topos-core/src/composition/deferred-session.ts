/**
 * 会话级展开状态（D2）：**从投影后的模型历史推导**，不另存任何状态。
 *
 * 两件事分开推（`RestoredExpansions`）：
 *
 *  - **说明在历史里**（`documented`）：有一次加载工具的 `tool_use`，且配对的 `tool_result` 不是错误；
 *  - **工具该在表上**（`advertised`）：上一条之外，还有一次组内工具的 `tool_use` **且配对结果不是错误**
 *    ——加载结果可能已被压缩摘掉，但留着一次成功的组内调用，工具留在表上更一致。被拒的调用
 *    （未加载就直接调，回 `invalid-input`）不算：那时说明从未送达过。
 *
 * 只靠第二条恢复的组在表上、说明却不在历史里，再加载一次仍送达正文（`deferred-runtime.ts`）。
 * 只读投影而不读原始日志，是这条规则的要害：压缩把它们都摘掉之后，投影里就没有了，于是自动回到未展开。
 */
import { createModelRequestAssembler } from '../session/index.js';
import type { ModelMessage, SessionLog } from '../session/index.js';

import type { DeferralRuntime, RestoredExpansions } from './deferred-runtime.js';
import { LOAD_CAPABILITY_TOOL_NAME, type DeferredGroupFallback } from './deferred-tools.js';

function requestedNames(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) {
    return [];
  }
  const names = (input as Record<string, unknown>).names;
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : [];
}

/** 纯函数：给定投影历史与本次激活的组（组名 → 组内工具名），返回恢复出来的展开状态。 */
export function expandedGroupsOf(
  messages: readonly ModelMessage[],
  groups: ReadonlyMap<string, readonly string[]>,
): RestoredExpansions {
  const loads = new Map<string, readonly string[]>();
  const uses = new Map<string, string>();
  const documented = new Set<string>();
  const advertised = new Set<string>();
  const ownerOf = (tool: string): string | undefined =>
    [...groups].find(([, tools]) => tools.includes(tool))?.[0];
  for (const message of messages) {
    for (const block of message.content) {
      if (block.kind === 'tool_use' && block.name === LOAD_CAPABILITY_TOOL_NAME) {
        loads.set(block.callId, requestedNames(block.input));
      } else if (block.kind === 'tool_use') {
        const owner = ownerOf(block.name);
        if (owner !== undefined) {
          uses.set(block.callId, owner);
        }
      } else if (block.kind === 'tool_result' && block.isError !== true) {
        for (const key of (loads.get(block.callId) ?? []).filter((one) => groups.has(one))) {
          documented.add(key);
          advertised.add(key);
        }
        const owner = uses.get(block.callId);
        if (owner !== undefined) {
          advertised.add(owner);
        }
      }
    }
  }
  return { advertised, documented };
}

function sameFallback(left: DeferredGroupFallback, right: DeferredGroupFallback): boolean {
  return left.key === right.key && left.owner === right.owner && left.reason === right.reason;
}

/**
 * 运行开始时：把历史里的展开状态交给本次运行的延迟状态，连同上一张工具表的顺序；顺带算出
 * 本次要记的退回原因——**同一会话里同组同原因只记一次**（此前任何一条 `run.tools` 记过的都不再记）。
 */
export async function restoreExpansions(
  log: SessionLog,
  runId: string,
  deferral: DeferralRuntime | undefined,
  fallbacks: readonly DeferredGroupFallback[],
): Promise<readonly DeferredGroupFallback[]> {
  const records = await log.records();
  let previous: readonly string[] = [];
  const recorded: DeferredGroupFallback[] = [];
  for (const record of records) {
    if (record.value.type === 'run.tools') {
      previous = record.value.tools.map((tool) => tool.name);
      recorded.push(...(record.value.deferredFallbacks ?? []));
    }
  }
  if (deferral !== undefined) {
    const history = await createModelRequestAssembler({ log, audience: { runId } }).history();
    deferral.restore(
      expandedGroupsOf(
        history.messages,
        new Map(deferral.active.map(({ group, toolNames }) => [group.key, toolNames])),
      ),
      previous,
    );
  }
  return fallbacks.filter(
    (fallback, index) =>
      !recorded.some((one) => sameFallback(one, fallback)) &&
      fallbacks.findIndex((one) => sameFallback(one, fallback)) === index,
  );
}
