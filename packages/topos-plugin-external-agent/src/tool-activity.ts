import {
  toolPresentationReceiptEvent,
  type AgentEvent,
  type ToolKind,
  type ToolStatus,
  type ToolUiPresentation,
} from '@topos/core/protocol';
import type { ProviderToolEvent } from './providers/engine-events.js';
import { completionRest } from './providers/output-stream.js';

interface Activity {
  readonly name: string;
  readonly kind: ToolKind;
  readonly files: readonly string[];
  output: string;
  done: boolean;
}

/** 命令没跑通、外部 Agent 继续往下走时补在输出末尾的说明（既有文字，未改）。 */
const COMMAND_FAILED_NOTE = '\n命令未通过，外部 Agent 继续执行后续步骤。\n';

/**
 * 一轮里每次工具调用的投影状态：开始只播一次，输出只追加，结束只播一次。
 * `presentationOf` 由呈现层给出（MCP 工具的标题与图标）。
 */
export function createToolState(
  turn: string,
  presentationOf: (name: string) => ToolUiPresentation | undefined,
) {
  const tools = new Map<string, Activity>();
  function start(
    id: string,
    name: string,
    kind: ToolKind,
    input: unknown,
    files: readonly string[],
  ): AgentEvent[] {
    if (tools.has(id)) {
      return [];
    }
    tools.set(id, { name, kind, files, output: '', done: false });
    const started: AgentEvent = {
      type: 'tool.started',
      callId: `${turn}:${id}`,
      name,
      kind,
      input,
    };
    const uiPresentation = presentationOf(name);
    return uiPresentation === undefined
      ? [started]
      : [started, toolPresentationReceiptEvent({ callId: `${turn}:${id}`, uiPresentation })];
  }
  function progress(id: string, text: string): AgentEvent[] {
    const tool = tools.get(id);
    if (!tool || tool.done || text === '') {
      return [];
    }
    tool.output += text;
    return [{ type: 'tool.progress', callId: `${turn}:${id}`, text }];
  }
  /** 完成时拿到整段输出：只追加还没显示过的那一截，不再整段重复（design §5）。 */
  function complete(id: string, final: string): AgentEvent[] {
    const tool = tools.get(id);
    return tool === undefined ? [] : progress(id, completionRest(tool.output, final));
  }
  function end(id: string, status: ToolStatus): AgentEvent[] {
    const tool = tools.get(id);
    if (!tool || tool.done) {
      return [];
    }
    tool.done = true;
    return [
      {
        type: 'tool.finished',
        callId: `${turn}:${id}`,
        name: tool.name,
        kind: tool.kind,
        status,
      },
    ];
  }

  return { tools, start, progress, complete, end };
}

export type ToolState = ReturnType<typeof createToolState>;

/** Codex 命令没跑通：先补说明再结束（与旧观察路径同一顺序）。 */
export function commandFailedFrames(state: ToolState, id: string): AgentEvent[] {
  return state.progress(id, COMMAND_FAILED_NOTE);
}

/** 适配器已定形的工具事件 → 帧与「本轮写过」的文件。 */
export function applyToolEvent(
  state: ToolState,
  event: ProviderToolEvent,
): { events: AgentEvent[]; files: string[] } {
  if (event.phase === 'start') {
    return {
      events: state.start(event.callId, event.name, event.toolKind, event.input, event.files),
      files: [],
    };
  }
  if (event.phase === 'progress') {
    return { events: state.progress(event.callId, event.text), files: [] };
  }
  const known = state.tools.get(event.callId);
  const events = state.complete(event.callId, event.output);
  if (event.commandFailed) {
    events.push(...commandFailedFrames(state, event.callId));
  }
  events.push(...state.end(event.callId, event.status));
  const files = event.status === 'ok' ? [...(event.files ?? known?.files ?? [])] : [];
  return { events, files };
}
