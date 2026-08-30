/**
 * 协议事件 → 视图事件。**全包唯一一处认识两边的地方。**
 *
 * 把它单独拎出来，是为了让 `.eslintrc.cjs` 那条「渲染层不得 import `@topos/core`」
 * 有一个合法落点：翻译必须存在，但它属于协议消费路径，不属于渲染。
 *
 * 核心协议事件直接翻译；插件事件先查询 owner 注册的纯数据格式器。
 * 格式器缺席或失败时保留带事件类型的通用提示，不吞掉未知事件。
 * 第三条（`run.started` 不带运行标识）也已补上字段，
 * 但**必须按可能缺省处理**：增补之前版本发出的帧不带它，而解码器刻意不从帧头补齐——
 * 补齐会破坏「已知事件对象原样转发」这条更根本的性质。
 */
import { isSuccessfulRun } from '@topos/core/protocol';
import type { AgentEvent, RunStatus, ToolKind, ToolStatus, Usage } from '@topos/core/protocol';

import { formatBytes } from '../render/bytes-format.js';
import type { KernelPluginRegistrar } from '@topos/core';
import { TOOL_CATEGORIES, TOOL_OUTCOMES } from '../render/types.js';
import type {
  RunOutcome,
  RunSummary,
  ToolCategory,
  ToolOutcome,
  ViewChannel,
  ViewEvent,
} from '../render/types.js';

/** 入参摘要的长度上限。一行行内摘要，不是日志。 */
export const DETAIL_LIMIT = 72;

/** 优先抽出的短字段——有它们就不必把整份 JSON 甩到终端上。 */
const BRIEF_KEYS = [
  'path',
  'file',
  'filepath',
  'file_path',
  'target',
  'command',
  'cmd',
  'script',
  'query',
  'pattern',
  'glob',
  'name',
] as const;

/** 正文类字段：写进摘要等于把文件内容糊在工具行上。 */
const HEAVY_KEYS = new Set([
  'content',
  'contents',
  'body',
  'text',
  'html',
  'data',
  'source',
  'code',
  'input',
  'prompt',
]);

/**
 * 把形状未知的工具入参压成一行。
 *
 * 协议明说 `input` 的形状由工具自定，因此这里**不假设必有某字段**——但若碰巧
 * 带了 path / command 这类短字段，就只报它。否则丢掉 content 等正文后再 JSON 化。
 * 实测 Write 把整份 HTML 塞进 detail，对话区直接变成日志墙。
 */
export function summarizeInput(input: unknown): string | undefined {
  if (input === undefined || input === null) {
    return undefined;
  }
  if (typeof input === 'string') {
    return clampDetail(flatten(input));
  }
  if (typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Readonly<Record<string, unknown>>;
    const brief = briefField(record);
    if (brief !== undefined) {
      return clampDetail(brief);
    }
    const light = lightObject(record);
    if (light === undefined) {
      return undefined;
    }
    const text = safeStringify(light);
    return text === undefined ? undefined : clampDetail(flatten(text));
  }
  const text = safeStringify(input);
  return text === undefined ? undefined : clampDetail(flatten(text));
}

function briefField(record: Readonly<Record<string, unknown>>): string | undefined {
  for (const key of BRIEF_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return flatten(value);
    }
  }
  return undefined;
}

function lightObject(
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (HEAVY_KEYS.has(key)) {
      continue;
    }
    if (typeof value === 'string' && value.length > DETAIL_LIMIT) {
      out[key] = `${value.slice(0, DETAIL_LIMIT - 1)}…`;
      continue;
    }
    out[key] = value;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

function flatten(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function clampDetail(text: string): string | undefined {
  if (text === '') {
    return undefined;
  }
  return text.length <= DETAIL_LIMIT ? text : `${text.slice(0, DETAIL_LIMIT - 1)}…`;
}

function safeStringify(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    // 循环引用等：入参是别人给的，序列化失败不该把一次渲染变成崩溃。
    return undefined;
  }
}

function categoryOf(kind: ToolKind): ToolCategory {
  return (TOOL_CATEGORIES as readonly string[]).includes(kind) ? (kind as ToolCategory) : 'other';
}

function outcomeOf(status: ToolStatus): ToolOutcome {
  return (TOOL_OUTCOMES as readonly string[]).includes(status) ? (status as ToolOutcome) : 'error';
}

/**
 * 运行结局的映射。
 *
 * `max_turns` 与 `truncated` **各自成一态**，绝不并进 `ok`——协议把它们分开
 * 正是为了不让"没做完"读成"做完了"，呈现层把它们合回去等于把这份努力作废。
 * 未知结局（次版本增补）落到 `unknown`：降级呈现，但**判定上归入非成功一侧**。
 */
const RUN_OUTCOME_MAP: Readonly<Record<RunStatus, RunOutcome>> = {
  ok: 'ok',
  error: 'error',
  interrupted: 'interrupted',
  max_turns: 'max-turns',
  truncated: 'truncated',
  /**
   * 端点回了一个本端不认识的终止原因（协议次版本 5 增设的第六态）。
   *
   * 映到呈现层的 `unknown`：两者说的是同一件事——**这次运行到底算不算完成，
   * 我们不知道**。落在非成功一侧是唯一安全的处置（退出码因此是 1），
   * 而端点原样回的那个字符串由协议经 `notice` 与会话日志留痕，不在这条路上丢失。
   */
  unknown_stop: 'unknown',
};

export function runOutcomeOf(status: RunStatus): RunOutcome {
  return RUN_OUTCOME_MAP[status] ?? 'unknown';
}

/** 只有 `ok` 算成功。转出来供命令层做退出码映射（tasks 第 5 节）时用同一份判据。 */
export function isSuccessOutcome(status: RunStatus): boolean {
  return isSuccessfulRun(status);
}

function summaryOf(usage: Usage): RunSummary {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    turns: usage.turns,
    wallMs: usage.wallMs,
  };
}

const EMPTY_SUMMARY: RunSummary = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

function channelOf(channel: string): ViewChannel {
  return channel === 'reasoning' ? 'reasoning' : 'answer';
}

/**
 * 翻译一个协议事件。返回 `undefined` 表示"这个事件没有呈现意图"。
 *
 * 未知事件**必须降级成一行提示而不是被丢掉**：协议 README 明写界面对未知事件
 * 降级呈现、不得崩溃。悄悄丢弃在功能上等价于崩溃前的沉默——三方插件发来的东西
 * 会凭空消失，而现场没有任何线索。
 */
const CORE_VIEW_EVENTS = new Set([
  'run.started',
  'message.delta',
  'message.end',
  'tool.pending',
  'tool.progress',
  'tool.started',
  'tool.finished',
  'notice',
  'error',
  'run.finished',
]);

function pluginView(
  event: AgentEvent,
  presentations: KernelPluginRegistrar['eventPresentations'],
): ViewEvent {
  const eventType = event.type === '$unknown' ? event.unknownType : event.type;
  for (const { contribution } of presentations) {
    if (contribution.eventType !== eventType) {
      continue;
    }
    try {
      const lines = contribution.summarize(event);
      if (lines?.length === 1 && lines[0]?.tone === 'warning') {
        return { kind: 'note', level: 'warn', text: lines[0].text, code: contribution.id };
      }
      if (lines !== undefined) {
        return { kind: 'plugin-lines', lines };
      }
    } catch {
      break;
    }
  }
  return {
    kind: 'note',
    level: 'info',
    text: `收到本端不认识的事件：${eventType}`,
    code: eventType,
  };
}

export function translateEvent(
  event: AgentEvent,
  presentations: KernelPluginRegistrar['eventPresentations'] = [],
): ViewEvent | undefined {
  if (!CORE_VIEW_EVENTS.has(event.type)) {
    return pluginView(event, presentations);
  }
  switch (event.type) {
    case 'run.started':
      // `runId` 按**可能缺省**处理：类型上它是必填，但来自增补之前版本的帧里没有它，
      // 而解码器不会替我们从帧头补。断言它一定在，等于把旧端的帧渲染成 `undefined`。
      return {
        kind: 'run-started',
        runId: event.runId ?? undefined,
        sessionId: event.sessionId,
      };
    case 'message.delta':
      return {
        kind: 'text',
        channel: channelOf(event.channel),
        segmentId: event.messageId,
        text: event.text,
      };
    case 'message.end':
      return { kind: 'text-end', channel: channelOf(event.channel), segmentId: event.messageId };
    /*
     * 模型**正在生成**这次调用的入参（协议次版本 11）。
     *
     * 翻成既有的 `tool-started`，不新增视图事件：渲染层早就按 `callId` 去重
     * （"同一个 callId 重复开始：更新已有那一行，绝不再追加一行"），于是
     * pending → pending → started 落在**同一行**上，字节数一路长上去，最后被
     * 真正的入参摘要顶替。新增一种视图事件反而要在渲染层再写一遍归组。
     *
     * `category` 走 `other`：这一刻还不知道它是读是写——`kind` 由工具分发时定，
     * 而那要等入参收全。猜一个会让图标在真正开始时跳变。
     */
    case 'tool.pending':
      return {
        kind: 'tool-started',
        callId: event.callId,
        name: event.name,
        category: 'other',
        detail: `接收入参 ${formatBytes(event.bytes)}`,
      };
    case 'tool.progress':
      return { kind: 'tool-progress', callId: event.callId, text: event.text };
    case 'tool.started':
      return {
        kind: 'tool-started',
        callId: event.callId,
        name: event.name,
        category: categoryOf(event.kind),
        detail: summarizeInput(event.input),
      };
    case 'tool.finished':
      return {
        kind: 'tool-finished',
        callId: event.callId,
        // 同 `run.started.runId`：类型上必填，但增补之前的帧里没有，
        // 解码器也不替它补。按**可能缺省**处理，断言它一定在就会渲染出 `undefined`。
        name: event.name ?? undefined,
        category: categoryOf(event.kind),
        outcome: outcomeOf(event.status),
        durationMs: event.durationMs,
        detail: event.error === undefined ? undefined : event.error.message,
      };
    case 'notice':
      return { kind: 'note', level: event.level, text: event.message, code: event.code };
    case 'error':
      return {
        kind: 'note',
        level: 'error',
        text: event.error.message,
        code: event.error.code,
      };
    case 'run.finished':
      return {
        kind: 'run-finished',
        outcome: runOutcomeOf(event.status),
        summary: summaryOf(event.usage),
        detail: event.error === undefined ? undefined : event.error.message,
        code: event.error === undefined ? undefined : event.error.code,
      };
    case '$unknown':
      return {
        kind: 'note',
        level: 'info',
        text: `收到本端不认识的事件：${event.unknownType}`,
        code: event.unknownType,
      };
  }
}

/** 运行尚未收尾时的空摘要。命令层在异常收场时也要能给出一份形状完整的摘要。 */
export { EMPTY_SUMMARY };
