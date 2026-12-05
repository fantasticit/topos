/**
 * **插件内归一事件：适配器把各家协议直接翻成同一组结构化事件。**
 *
 * 呈现、观测、执行详情、轮次用量此前各自解释一遍原生协议（`observation.data` 里的 JSON-RPC
 * 通知或 stream-json 行）。这里把「工具开始 / 输出 / 结束」「公开思考」「本轮用量」在适配器
 * 出口就定形，下游只认结构；认不出的仍落 `observation`，历史任务日志也仍是 `observation`，
 * 两条路投影出的帧逐字节相同（`test/providers/engine-events-replay.test.ts`）。
 *
 * 字段出处（不编造）：
 *  - Codex：`research/codex-schema/v2/` 的 `ItemStartedNotification` / `ItemCompletedNotification`
 *    （`ThreadItem` 的 `commandExecution`、`fileChange`、`mcpToolCall`、`dynamicToolCall`，
 *    `CommandExecutionStatus`）、`CommandExecutionOutputDeltaNotification`（`itemId/delta`）、
 *    `ReasoningSummaryTextDeltaNotification`（`delta`）、`ThreadTokenUsageUpdatedNotification`
 *    （`tokenUsage.total/last/modelContextWindow`，`last.inputTokens`）。
 *  - Claude：`@anthropic-ai/sdk` 的 `BetaToolUseBlock`（`id/name/input`）、
 *    `BetaToolResultBlockParam`（`tool_use_id/content/is_error`）、`BetaThinkingDelta`
 *    （`thinking`）；录制 `claude-stream-1796133520809.jsonl` 第 27、41、45 行是同形实例。
 */
import type { ToolKind, ToolStatus, ToolUiPresentation } from '@topos/core/protocol';
import type { ProviderUsage } from '../ports.js';
import { record } from './shared.js';
import {
  bridgedClaudeTool,
  NO_BRIDGED_TOOLS,
  TOOL_BRIDGE_SERVER,
  type BridgedTools,
} from './tool-bridge.js';

export type ProviderToolEvent =
  | {
      readonly kind: 'tool';
      readonly phase: 'start';
      readonly callId: string;
      readonly name: string;
      readonly toolKind: ToolKind;
      readonly input: unknown;
      /** 成功结束后要登记为「本轮写过」的文件。 */
      readonly files: readonly string[];
      /**
       * 工具自己声明的展示信息（桥接工具才有，取自平台端口）。写进事件本身，重放时不依赖当时
       * 的工具表；缺席即由呈现层按名字决定。
       */
      readonly presentation?: ToolUiPresentation;
    }
  | {
      readonly kind: 'tool';
      readonly phase: 'progress';
      readonly callId: string;
      readonly text: string;
    }
  | {
      readonly kind: 'tool';
      readonly phase: 'end';
      readonly callId: string;
      readonly status: ToolStatus;
      /** 完成时的整段输出；呈现层只追加还没显示过的那一截（`output-stream.ts`）。 */
      readonly output: string;
      /** 结束时才定下来的文件清单；缺席即沿用开始时那份。 */
      readonly files?: readonly string[];
      /** 命令本身没跑通、但 Agent 会继续往下走：这一步不算失败。 */
      readonly commandFailed?: true;
    };

/** 程序主动公开的思考流 / 摘要；不含签名与未公开推理。 */
export interface ProviderThinkingEvent {
  readonly kind: 'thinking';
  readonly text: string;
}

/** 本轮到此为止的累计用量，以及程序报出的最近一次模型输入与上下文窗口。 */
export interface ProviderUsageEvent {
  readonly kind: 'usage';
  readonly usage: ProviderUsage;
  readonly latestInputTokens?: number;
  readonly contextWindow?: number;
}

interface ToolDescriptor {
  readonly name: string;
  readonly kind: ToolKind;
  readonly input: unknown;
  readonly files: string[];
  readonly output: string;
  readonly presentation?: ToolUiPresentation;
}

/** 桥接工具的类别与展示信息取端口给的那一份；工具没声明的那一格按缺省。 */
function bridgedFacts(
  bridged: BridgedTools,
  tool: string,
): { readonly kind: ToolKind; readonly presentation?: ToolUiPresentation } {
  const declared = bridged.get(tool);
  return {
    kind: declared?.kind ?? 'other',
    ...(declared?.presentation === undefined ? {} : { presentation: declared.presentation }),
  };
}

export function contentText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return Array.isArray(value)
    ? value.map((part) => String(record(part).text ?? '')).join('\n')
    : '';
}

export function claudeKind(name: string): ToolKind {
  if (['Write', 'Edit', 'MultiEdit'].includes(name)) {
    return 'write';
  }
  if (name === 'Bash' || name === 'PowerShell') {
    return 'exec';
  }
  if (name === 'Read') {
    return 'read';
  }
  return ['Grep', 'Glob'].includes(name) ? 'search' : 'other';
}

/** 条目是不是本插件挂的工具服务上的一次调用（桥接工具）。 */
export function codexBridgedItem(item: Record<string, unknown>): boolean {
  return item.type === 'mcpToolCall' && item.server === TOOL_BRIDGE_SERVER;
}

/**
 * `bridged` 是这一轮的桥接工具查找表：`mcpToolCall` 的 `server` 是本插件挂的工具服务时，类别与
 * 展示信息取表里的那一份（名字本来就是工具名）。
 */
export function codexActivity(
  item: Record<string, unknown>,
  bridged: BridgedTools = NO_BRIDGED_TOOLS,
): ToolDescriptor | undefined {
  if (item.type === 'commandExecution') {
    return {
      name: 'Bash',
      kind: 'exec',
      input: { command: item.command },
      files: [],
      output: String(item.aggregatedOutput ?? ''),
    };
  }
  if (item.type === 'fileChange') {
    const changes = (Array.isArray(item.changes) ? item.changes : []).map(record);
    return {
      name: 'Edit',
      kind: 'write',
      input: { file_path: changes[0]?.path, changes },
      files: changes
        .filter(
          (change) => record(change.kind).type !== 'delete' && typeof change.path === 'string',
        )
        .map((change) => String(change.path)),
      output: changes
        .map((change) => `${String(change.path)}\n${String(change.diff ?? '')}`)
        .join('\n'),
    };
  }
  if (item.type === 'mcpToolCall' || item.type === 'dynamicToolCall') {
    const name = String(item.tool ?? '外部工具');
    return {
      name,
      kind: 'other',
      ...(codexBridgedItem(item) ? bridgedFacts(bridged, name) : {}),
      input: item.arguments,
      files: [],
      output: contentText(record(item.result).content),
    };
  }
  return undefined;
}

/** `CommandExecutionStatus` 之外的条目只有 `completed` 算成功；命令没跑通不算这一步失败。 */
function codexEnd(item: Record<string, unknown>, descriptor: ToolDescriptor): ProviderToolEvent {
  const commandFailed = item.type === 'commandExecution' && item.status !== 'completed';
  return {
    kind: 'tool',
    phase: 'end',
    callId: String(item.id),
    status: item.status === 'completed' || commandFailed ? 'ok' : 'error',
    output: descriptor.output,
    files: descriptor.files,
    ...(commandFailed ? { commandFailed: true as const } : {}),
  };
}

/**
 * Codex 的一条工具条目（`item/started` 或 `item/completed` 的 `params.item`）。
 * 认不出的条目交回 `undefined`，由调用方按原样落 `observation`。
 * `started` 为假表示没见过它的开始（例如中途接上），完成时补一帧开始。
 */
export function codexItemEvents(
  stage: 'started' | 'completed',
  item: Record<string, unknown>,
  started: boolean,
  bridged: BridgedTools = NO_BRIDGED_TOOLS,
): ProviderToolEvent[] | undefined {
  const descriptor = typeof item.id === 'string' ? codexActivity(item, bridged) : undefined;
  if (descriptor === undefined) {
    return undefined;
  }
  const start: ProviderToolEvent = {
    kind: 'tool',
    phase: 'start',
    callId: String(item.id),
    name: descriptor.name,
    toolKind: descriptor.kind,
    input: descriptor.input,
    files: descriptor.files,
    ...(descriptor.presentation === undefined ? {} : { presentation: descriptor.presentation }),
  };
  if (stage === 'started') {
    return [start];
  }
  return started ? [codexEnd(item, descriptor)] : [start, codexEnd(item, descriptor)];
}

/**
 * 助手消息里的一个非正文块：`tool_use` 定形为工具开始，其余交回 `undefined`。
 * 名字带本插件工具服务前缀的是桥接工具：名字取工具名，类别与展示信息取 `bridged` 里的那一份。
 */
export function claudeBlockEvent(
  block: Record<string, unknown>,
  bridged: BridgedTools = NO_BRIDGED_TOOLS,
): ProviderToolEvent | undefined {
  if (block.type !== 'tool_use' || typeof block.id !== 'string') {
    return undefined;
  }
  const input = record(block.input);
  const tool = bridgedClaudeTool(String(block.name));
  if (tool !== undefined) {
    const { kind, ...facts } = bridgedFacts(bridged, tool);
    return {
      kind: 'tool',
      phase: 'start',
      callId: block.id,
      name: tool,
      toolKind: kind,
      input,
      files: [],
      ...facts,
    };
  }
  const name = String(block.name);
  const files =
    ['Write', 'Edit', 'MultiEdit'].includes(name) && typeof input.file_path === 'string'
      ? [input.file_path]
      : [];
  return {
    kind: 'tool',
    phase: 'start',
    callId: block.id,
    name,
    toolKind: claudeKind(name),
    input,
    files,
  };
}

/**
 * `user` 消息里的工具结果逐个定形为工具结束；一个都没有就交回 `undefined`。
 *
 * `interrupted(callId)` 为真的失败结果按取消定形、不带输出：这一轮已被用户停止时，程序会给还没
 * 结束的调用合成一份失败结果，那段文字说的不是实际发生的事；端口按取消结算的调用，程序只看得到
 * 错误标记。调用方只对桥接工具这样判。
 */
export function claudeUserEvents(
  raw: Record<string, unknown>,
  interrupted: (callId: string) => boolean = () => false,
): ProviderToolEvent[] | undefined {
  if (raw.type !== 'user') {
    return undefined;
  }
  const blocks = record(raw.message).content;
  const results = (Array.isArray(blocks) ? blocks : [])
    .map(record)
    .filter((block) => block.type === 'tool_result');
  if (results.length === 0) {
    return undefined;
  }
  return results.map((block) => {
    const callId = String(block.tool_use_id);
    if (block.is_error === true && interrupted(callId)) {
      return { kind: 'tool', phase: 'end', callId, status: 'cancelled', output: '' };
    }
    return {
      kind: 'tool',
      phase: 'end',
      callId,
      status: block.is_error === true ? 'error' : 'ok',
      output: contentText(block.content),
    };
  });
}

/** 只有程序报出的数是非负安全整数才转交；说不准即缺席。 */
function reported(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function codexUsageEvent(
  usage: ProviderUsage,
  tokenUsage: Record<string, unknown>,
): ProviderUsageEvent {
  const latestInputTokens = reported(record(tokenUsage.last).inputTokens);
  const contextWindow = reported(tokenUsage.modelContextWindow);
  return {
    kind: 'usage',
    usage,
    ...(latestInputTokens === undefined ? {} : { latestInputTokens }),
    ...(contextWindow === undefined ? {} : { contextWindow }),
  };
}
