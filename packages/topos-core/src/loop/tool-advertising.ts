/**
 * 广告给模型的工具表（`openspec/changes/topos-deferred-capabilities`）。
 *
 * 可执行全集（`options.tools`）在运行开始时定死，审批、类别、展示回执都按它快照；
 * 每一步发给模型的那张表是它的子集，只在两步之间变大。
 *
 * 变大的那一刻有三件事，顺序不可换：
 *
 *  1. 重算 `toolSchemas`：已广告的保持原位，新增的按全集顺序**追加在末尾**——字节差异最小；
 *  2. 追加一条**全量** `run.tools`（`expandedBy` = 触发展开的 `callId`）——每一步发出的工具表
 *     因此都能从会话日志重建（某一步的表 = 该步 `assistant.message` 之前最近的那条）；
 *  3. `model.cache?.rebase()`——追加式缓存守卫把工具表算进第 0 段，不承认这次变更，下一步
 *     就抛 `MODEL_CACHE_PREFIX_MUTATED`（归 `fatal`，不重试），运行当场终止。
 */
import type { ToolSchema } from '../model/types.js';
import type { RunToolDefinition, ToolCallRecord } from '../session/types.js';
import type { Tool } from '../tools/types.js';

import type { RunState } from './state.js';
import type { ToolCallOutcome } from './types.js';

export function toolSchemaOf(tool: Tool): ToolSchema {
  return { name: tool.name, description: tool.description, schema: tool.inputSchema };
}

/** `run.tools` 里的一项。两处写入（运行开始、每次展开）共用这一个形状。 */
export function runToolDefinitionOf(tool: Tool): RunToolDefinition {
  return { name: tool.name, description: tool.description, inputSchema: tool.inputSchema };
}

/** 第一步广告的名字：没有延迟配置即全集。 */
export function initialAdvertised(
  tools: readonly Tool[],
  advertised: readonly string[] | undefined,
): string[] {
  const names = tools.map((tool) => tool.name);
  // 顺序取广告方给的那一份（恢复的展开排在表尾），只保留全集里确有的名字。
  return advertised === undefined ? names : advertised.filter((name) => names.includes(name));
}

/** 派发用的执行表：只交已广告的工具，没广告的名字由拒绝语接住。 */
export function advertisedTools(state: RunState): readonly Tool[] {
  const tools = state.options.tools ?? [];
  if (state.options.toolDeferral === undefined) {
    return tools;
  }
  return tools.filter((tool) => state.advertised.includes(tool.name));
}

function schemasOf(state: RunState): ToolSchema[] {
  const byName = new Map((state.options.tools ?? []).map((tool) => [tool.name, tool]));
  return state.advertised.flatMap((name) => {
    const tool = byName.get(name);
    return tool === undefined ? [] : [toolSchemaOf(tool)];
  });
}

function newlyAdvertised(
  state: RunState,
  outcome: ToolCallOutcome,
  input: unknown,
): readonly string[] {
  const wanted = new Set(state.options.toolDeferral?.advertise(outcome, input) ?? []);
  return (state.options.tools ?? [])
    .map((tool) => tool.name)
    .filter((name) => wanted.has(name) && !state.advertised.includes(name));
}

/**
 * 分流之后（结果已落日志）检查本步有没有展开。每个使广告集合变大的结局各记一条 `run.tools`；
 * 本步有任何展开就承认一次缓存前部变更。
 */
export async function advertiseExpansions(
  state: RunState,
  calls: readonly ToolCallRecord[],
  outcomes: readonly ToolCallOutcome[],
): Promise<void> {
  if (state.options.toolDeferral === undefined) {
    return;
  }
  const inputs = new Map(calls.map((call) => [call.callId, call.input]));
  let expanded = false;
  for (const outcome of outcomes) {
    const added = newlyAdvertised(state, outcome, inputs.get(outcome.callId));
    if (added.length === 0) {
      continue;
    }
    state.advertised.push(...added);
    state.toolSchemas = schemasOf(state);
    const byName = new Map((state.options.tools ?? []).map((tool) => [tool.name, tool]));
    await state.options.log.append([
      {
        type: 'run.tools',
        runId: state.options.runId,
        tools: state.advertised.flatMap((name) => {
          const tool = byName.get(name);
          return tool === undefined ? [] : [runToolDefinitionOf(tool)];
        }),
        expandedBy: outcome.callId,
      },
    ]);
    expanded = true;
  }
  if (expanded) {
    state.options.model.cache?.rebase();
  }
}
