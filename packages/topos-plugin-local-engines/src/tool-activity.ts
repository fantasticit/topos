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

/**
 * 一次工具调用在界面上那一行的标识：轮次（指令标识）加本机程序的原生调用标识。工具帧与经平台
 * 调用工具时交出的关联键（`node/session-input/engine-tools.ts`）都只从这里拼，审批卡才对得上行。
 */
export function toolRowId(turn: string, nativeCallId: string): string {
  return `${turn}:${nativeCallId}`;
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
    /** 开始事件自带的展示信息（工具自己的声明）；有就用它，不再按名字推断。 */
    declared?: ToolUiPresentation,
  ): AgentEvent[] {
    if (tools.has(id)) {
      return [];
    }
    tools.set(id, { name, kind, files, output: '', done: false });
    const started: AgentEvent = {
      type: 'tool.started',
      callId: toolRowId(turn, id),
      name,
      kind,
      input,
    };
    const uiPresentation = declared ?? presentationOf(name);
    return uiPresentation === undefined
      ? [started]
      : [started, toolPresentationReceiptEvent({ callId: toolRowId(turn, id), uiPresentation })];
  }
  function progress(id: string, text: string): AgentEvent[] {
    const tool = tools.get(id);
    if (!tool || tool.done || text === '') {
      return [];
    }
    tool.output += text;
    return [{ type: 'tool.progress', callId: toolRowId(turn, id), text }];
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
        callId: toolRowId(turn, id),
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
      events: state.start(
        event.callId,
        event.name,
        event.toolKind,
        event.input,
        event.files,
        event.presentation,
      ),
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
