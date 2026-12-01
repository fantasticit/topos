import { antigravityTool } from './providers/antigravity-tool.js';
import {
  toolPresentationReceiptEvent,
  type AgentEvent,
  type ToolKind,
  type ToolUiPresentation,
} from '@topos/core/protocol';
import type { ExternalProvider, ProviderEvent } from './ports.js';
import { record } from './providers/shared.js';
import { claudeKind, codexActivity, contentText } from './providers/engine-events.js';
import {
  applyToolEvent,
  commandFailedFrames,
  createToolState as createActivityState,
  type ToolState,
} from './tool-activity.js';

/** 正在成形的那次调用；`chunks` 攒的是入参原文，`announced` 是上次播报时的字节数。 */
interface PendingCall {
  readonly id: string;
  readonly name: string;
  bytes: number;
  announced: number;
  readonly chunks: string[];
}

/**
 * 收下一片入参，**够一档才播一帧**。
 *
 * 片本身一律收进 `chunks`（入参要靠它们拼完整），播不播只影响屏幕上那个字节数。
 */
function pendingDelta(
  turn: string,
  tool: PendingCall | undefined,
  delta: Record<string, unknown>,
): AgentEvent[] {
  const partial = delta.partial_json;
  if (tool === undefined || typeof partial !== 'string') {
    return [];
  }
  tool.bytes += new TextEncoder().encode(partial).length;
  tool.chunks.push(partial);
  if (tool.bytes - tool.announced < PENDING_STEP) {
    return [];
  }
  tool.announced = tool.bytes;
  return [
    {
      type: 'tool.pending',
      callId: `${turn}:${tool.id}`,
      name: tool.name,
      bytes: tool.bytes,
    },
  ];
}

/**
 * 入参进度每推进这么多字节才播一帧。**1 KiB**：屏幕上那个数以 KB 为单位显示，
 * 低于一档的推进在界面上看不出来；调用一开场那一帧（`bytes: 0`）不受此限，
 * 「这次调用开始成形了」是另一件事，不能等到攒够一档才说。
 */
const PENDING_STEP = 1024;

export interface ProviderPresentation {
  /** 原生协议观察（历史任务日志与尚未定形的事件走这里）。 */
  observe(data: unknown): { events: AgentEvent[]; files: string[] };
  /**
   * 任一提供方事件：先认适配器已定形的 `tool`，再走旧观察翻译；其余事件不产工具帧。
   * 同一份录制经两条路投影出的帧逐字节相同（`test/providers/engine-events-replay.test.ts`）。
   */
  project(event: ProviderEvent): { events: AgentEvent[]; files: string[] };
  finish(status: 'completed' | 'failed' | 'cancelled'): AgentEvent[];
}

/** Provider 协议只在插件解释；宿主复用现有工具事件和文件预览。 */
export function createProviderPresentation(
  provider: ExternalProvider,
  turn: string,
): ProviderPresentation {
  const state = createToolState(turn);
  const { tools, start, complete, end } = state;
  /*
   * **入参流式进度按字节档合并。**
   *
   * `content_block_delta` 是模型逐 token 吐出的入参片段：实测一条真实会话里 88 次
   * 工具调用产出 8753 条 `tool.pending`，单次最多 1397 条，每条只把计数推进约 9 个
   * 字节。屏幕上只有一个字节数在动，人看不出 9 字节的差别——而这些帧逐条写进只追加
   * 的会话日志，那条日志因此 6.8 MB，其中 91% 是它们。
   *
   * 档位按字节而不按时钟：投影是纯函数，掺进时钟就得给它注入一个，而档位在同一段
   * 输入上给出同一串帧，用例读得出、回放对得上。
   */
  const pending = new Map<number, PendingCall>();
  function claude(value: Record<string, unknown>) {
    const events: AgentEvent[] = [];
    const files: string[] = [];
    if (value.type === 'content_block_start') {
      const block = record(value.content_block);
      if (block.type === 'tool_use' && typeof block.id === 'string') {
        pending.set(Number(value.index), {
          id: block.id,
          name: String(block.name),
          bytes: 0,
          announced: 0,
          chunks: [],
        });
        events.push({
          type: 'tool.pending',
          callId: `${turn}:${block.id}`,
          name: String(block.name),
          bytes: 0,
        });
        const uiPresentation = toolUiPresentationOf(String(block.name));
        if (uiPresentation !== undefined) {
          events.push(
            toolPresentationReceiptEvent({
              callId: `${turn}:${block.id}`,
              uiPresentation,
            }),
          );
        }
      }
    } else if (value.type === 'content_block_delta') {
      events.push(...pendingDelta(turn, pending.get(Number(value.index)), record(value.delta)));
    } else if (value.type === 'content_block_stop') {
      const formed = completedToolInput(pending.get(Number(value.index)));
      if (formed) {
        return claude(formed);
      }
    } else if (value.type === 'tool_use' && typeof value.id === 'string') {
      const input = record(value.input);
      const name = String(value.name);
      const paths =
        ['Write', 'Edit', 'MultiEdit'].includes(name) && typeof input.file_path === 'string'
          ? [input.file_path]
          : [];
      events.push(...start(value.id, name, claudeKind(name), input, paths));
    } else if (value.type === 'user') {
      const blocks = record(value.message).content;
      for (const raw of Array.isArray(blocks) ? blocks : []) {
        const block = record(raw);
        if (block.type !== 'tool_result') {
          continue;
        }
        const id = String(block.tool_use_id);
        // 已经流式显示过的输出不再整段重复（design §5）。
        events.push(...complete(id, contentText(block.content)));
        events.push(...end(id, block.is_error === true ? 'error' : 'ok'));
        if (block.is_error !== true) {
          files.push(...(tools.get(id)?.files ?? []));
        }
      }
    }
    return { events, files };
  }
  const observe = (data: unknown) => {
    if (provider === 'codex') {
      return codexObservation(record(data), state);
    }
    if (provider === 'gemini') {
      return geminiObservation(record(data), state);
    }
    if (provider === 'antigravity') {
      return antigravityObservation(record(data), state);
    }
    return claude(record(data));
  };
  return {
    observe,
    project: (event) => {
      if (event.kind === 'tool') {
        return applyToolEvent(state, event);
      }
      return event.kind === 'observation' ? observe(event.data) : { events: [], files: [] };
    },
    finish: (status) => finishActivities(turn, tools, pending, end, status),
  };
}

function createToolState(turn: string): ToolState {
  return createActivityState(turn, toolUiPresentationOf);
}

function antigravityObservation(value: Record<string, unknown>, state: ToolState) {
  const events: AgentEvent[] = [];
  const files: string[] = [];
  const step = record(value.step_update);
  if (
    value.event !== 'step_update' ||
    step.step_type !== 'tool' ||
    !Number.isSafeInteger(step.step_index)
  ) {
    return { events, files };
  }
  const tool = record(step.tool_info);
  const name = String(tool.name ?? step.tool_name ?? '外部工具');
  const id = `agy-${String(step.step_index)}`;
  if (state.tools.get(id)?.done) {
    return { events, files };
  }
  const input = record(tool.parameters);
  const write = ['write_to_file', 'replace_file_content', 'multi_replace_file_content'].includes(
    name,
  );
  const paths = write && typeof input.TargetFile === 'string' ? [input.TargetFile] : [];
  const kinds: Readonly<Record<string, ToolKind>> = {
    run_command: 'exec',
    view_file: 'read',
    grep_search: 'search',
    code_search: 'search',
    find_by_name: 'search',
    list_dir: 'search',
  };
  const kind: ToolKind = write ? 'write' : (kinds[name] ?? 'other');
  const display = antigravityTool(name, input);
  events.push(...state.start(id, display.name, kind, display.input, paths));
  if (step.state === 'DONE' || step.state === 'ERROR') {
    const text =
      typeof tool.output === 'string' ? tool.output : String(record(tool.error).message ?? '');
    events.push(...state.progress(id, text));
    const ok = step.state === 'DONE' && (tool.error === undefined || tool.error === null);
    events.push(...state.end(id, ok ? 'ok' : 'error'));
    if (ok) {
      files.push(...paths);
    }
  }
  return { events, files };
}

function finishActivities(
  turn: string,
  tools: ToolState['tools'],
  pending: Map<number, { id: string; name: string; bytes: number; chunks: string[] }>,
  end: ToolState['end'],
  status: 'completed' | 'failed' | 'cancelled',
): AgentEvent[] {
  const events = [...tools.keys()].flatMap((id) => end(id, toolStatusForTurn(status)));
  for (const tool of pending.values()) {
    if (!tools.has(tool.id)) {
      events.push({
        type: 'tool.finished',
        callId: `${turn}:${tool.id}`,
        name: tool.name,
        kind: claudeKind(tool.name),
        status: toolStatusForTurn(status),
      });
    }
  }
  pending.clear();
  return events;
}

const MESSAGE_TOOL_PRESENTATIONS: Readonly<Record<string, ToolUiPresentation>> = {
  conversation_read: { title: '读取对话', tone: 'violet', icon: 'messages-square' },
  agent_list_participants: { title: '查看协作参与者', tone: 'violet', icon: 'messages-square' },
  agent_post_message: { title: '发布消息', tone: 'violet', icon: 'messages-square' },
  agent_handoff: { title: '交接任务', tone: 'violet', icon: 'messages-square' },
};

/** 外部 Agent 的动态 MCP 命名只由提供方插件解释，UI 不再认识其编码。 */
function toolUiPresentationOf(name: string): ToolUiPresentation | undefined {
  const prefix = 'mcp__';
  if (!name.startsWith(prefix)) {
    return undefined;
  }
  const separator = name.indexOf('__', prefix.length);
  if (separator === prefix.length || separator < 0 || separator + 2 === name.length) {
    return undefined;
  }
  const server = name.slice(prefix.length, separator);
  const tool = name.slice(separator + 2);
  if (server === 'topos_conversation' && Object.hasOwn(MESSAGE_TOOL_PRESENTATIONS, tool)) {
    return MESSAGE_TOOL_PRESENTATIONS[tool];
  }
  return { title: `MCP · ${server} · ${tool}`, tone: 'indigo', icon: 'plug' };
}

function toolStatusForTurn(status: 'completed' | 'failed' | 'cancelled') {
  if (status === 'cancelled') {
    return 'cancelled' as const;
  }
  return status === 'completed' ? ('ok' as const) : ('error' as const);
}

function codexObservation(value: Record<string, unknown>, state: ToolState) {
  const { start, progress, complete, end } = state;
  const events: AgentEvent[] = [];
  const files: string[] = [];
  const params = record(value.params);
  if (value.method === 'item/commandExecution/outputDelta' && typeof params.delta === 'string') {
    return { events: progress(String(params.itemId), params.delta), files };
  }
  const item = value.method === 'item/started' ? record(params.item) : value;
  if (typeof item.id !== 'string') {
    return { events, files };
  }
  const descriptor = codexActivity(item);
  if (!descriptor) {
    return { events, files };
  }
  events.push(
    ...start(item.id, descriptor.name, descriptor.kind, descriptor.input, descriptor.files),
  );
  if (value.method === 'item/started') {
    return { events, files };
  }
  // 已经流式显示过的输出不再整段重复（design §5）。
  events.push(...complete(item.id, descriptor.output));
  const commandFailed = item.type === 'commandExecution' && item.status !== 'completed';
  const status = item.status === 'completed' || commandFailed ? 'ok' : 'error';
  if (commandFailed) {
    events.push(...commandFailedFrames(state, item.id));
  }
  events.push(...end(item.id, status));
  if (status === 'ok') {
    files.push(...descriptor.files);
  }
  return { events, files };
}

function completedToolInput(
  tool: { id: string; name: string; chunks: string[] } | undefined,
): Record<string, unknown> | undefined {
  if (!tool || !tool.chunks.length) {
    return undefined;
  }
  try {
    return {
      type: 'tool_use',
      id: tool.id,
      name: tool.name,
      input: JSON.parse(tool.chunks.join('')),
    };
  } catch {
    return undefined;
  }
}

/** 只呈现 CLI 主动公开的思考流/摘要，不显示签名或未公开推理。 */
export function providerThought(data: unknown): string | undefined {
  const value = record(data);
  if (value.type === 'content_block_delta') {
    const delta = record(value.delta);
    return delta.type === 'thinking_delta' && typeof delta.thinking === 'string'
      ? delta.thinking
      : undefined;
  }
  if (value.method === 'item/reasoning/summaryTextDelta') {
    const params = record(value.params);
    return typeof params.delta === 'string' ? params.delta : undefined;
  }
  return undefined;
}

/** 任一提供方事件里的公开思考：先认已定形的 `thinking`，再认历史观察。 */
export function providerEventThought(event: ProviderEvent): string | undefined {
  if (event.kind === 'thinking') {
    return event.text;
  }
  return event.kind === 'observation' ? providerThought(event.data) : undefined;
}

function geminiObservation(value: Record<string, unknown>, state: ToolState) {
  const events: AgentEvent[] = [];
  const files: string[] = [];
  if (
    value.type === 'tool_use' &&
    typeof value.tool_id === 'string' &&
    typeof value.tool_name === 'string'
  ) {
    // command-tool-name: 非数据用法 — 把外部引擎自己的工具名归一到展示层规范名称；
    // 实际 shell 由该引擎执行，不选择本机命令工具；类别判定在 `claudeKind`，已同时认两种拼法。
    const aliases: Record<string, string> = {
      run_shell_command: 'Bash',
      read_file: 'Read',
      read_many_files: 'Read',
      write_file: 'Write',
      replace: 'Edit',
      search_file_content: 'Grep',
      grep_search: 'Grep',
      glob: 'Glob',
      list_directory: 'Glob',
    };
    const name = aliases[value.tool_name] ?? value.tool_name;
    const input = record(value.parameters);
    const file = input.file_path ?? input.absolute_path;
    const paths =
      ['write_file', 'replace'].includes(value.tool_name) && typeof file === 'string' ? [file] : [];
    events.push(...state.start(value.tool_id, name, claudeKind(name), input, paths));
  } else if (value.type === 'tool_result' && typeof value.tool_id === 'string') {
    const text =
      typeof value.output === 'string' ? value.output : String(record(value.error).message ?? '');
    events.push(...state.progress(value.tool_id, text));
    events.push(...state.end(value.tool_id, value.status === 'success' ? 'ok' : 'error'));
    if (value.status === 'success') {
      files.push(...(state.tools.get(value.tool_id)?.files ?? []));
    }
  } else if (
    value.type === 'error' &&
    value.severity === 'warning' &&
    typeof value.message === 'string'
  ) {
    events.push({ type: 'notice', level: 'warn', message: value.message });
  }
  return { events, files };
}
