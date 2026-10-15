/**
 * **成员任务的结构化过程流**（执行导轨 B1，design §23.22 / C8-6）。
 *
 * 团队成员交给本插件执行时，它那一段执行流（段落、工具步骤、状态）此前作为本插件的呈现帧落进团长的
 * 对话流，由平台的转录画在顶层；团队插件的成员卡（隔离界面）画不了别家插件的行，执行导轨因此只能
 * 留在卡外。改成：本插件把同一批帧翻成**中性的结构化条目**，经成员运行时槽交回派活方
 * （`MemberRuntimeTask.onActivity`），由它在自己的卡里画导轨。
 *
 * 规矩：
 *  - **只交给派活的那一次调用**：路由按这次成员任务独有的会话标识登记，别的任务、别的派活方拿不到；
 *  - 每一条都带派活方给的归并键（`correlationKey`），派活方据它核对是不是自己那张卡；
 *  - 成员任务的过程帧**不再推给在线客户端**（转录顶层不再出现成员的过程段）；落盘照旧
 *    （`record`），重开会话时卡片不在场，那一段按转录的通用规则回到顶层（与迁移前 D14 同）。
 *
 * 条目是本插件的出口形状，结构与团队插件的 `MemberRuntimeActivity` 对齐，不依赖它的包。
 */
import { isUnknownAgentEvent, type AgentEvent } from '@topos/core/protocol';

import { EXTERNAL_SPEECH_FRAME, speechFieldsOf } from './conversation-message.js';
import type { ExternalTask } from './task-types.js';

/** 一条过程条目。 */
export type MemberActivityEntry =
  /** 一段话：`replace` 为真即整段替换同 `id` 的那一段，否则追加；`done` 即这一段说完了。 */
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly text: string;
      readonly replace: boolean;
      readonly done: boolean;
      readonly thinking?: true | undefined;
    }
  /**
   * 一个工具步骤的一帧（`tool.pending` / `tool.started` / `tool.progress` / `tool.finished` 原样）：
   * 同 `id` 的帧由派活方按与转录同一份折法折成一行，因此这里不预先摘要、不改写。
   */
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly frame: Readonly<Record<string, unknown>>;
    }
  /** 一句状态（提示、告警）。 */
  | { readonly kind: 'status'; readonly text: string; readonly level: 'info' | 'warn' };

export interface MemberActivity {
  /** 派活方给的归并键，原样带回。 */
  readonly key: string;
  readonly entry: MemberActivityEntry;
}

export type MemberActivitySink = (activity: MemberActivity) => void;

const TOOL_FRAMES = new Set(['tool.pending', 'tool.started', 'tool.progress', 'tool.finished']);

function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * 带署名的流式正文（`speech` 帧）→ 一段话。标识、是否说完、是否思考由呈现那一侧的 `speechFieldsOf`
 * 读；正文与「整段替换」在 `payload.speech` 上。说话人不进条目：这一段属于谁由派活方的卡说。
 */
function textEntry(event: AgentEvent): MemberActivityEntry | undefined {
  const fields = speechFieldsOf(event);
  const speech = record(record((event as { payload?: unknown }).payload).speech);
  if (fields === undefined || typeof speech.text !== 'string') {
    return undefined;
  }
  return {
    kind: 'text',
    id: fields.messageId,
    text: speech.text,
    replace: speech.replace === true,
    done: fields.done,
    ...(fields.thinking ? { thinking: true as const } : {}),
  };
}

/** 一帧 → 一条过程条目；不是过程（入参进度、回执、文件卡等）即 `undefined`。 */
export function memberActivityOf(event: AgentEvent): MemberActivityEntry | undefined {
  if (TOOL_FRAMES.has(event.type) && 'callId' in event && typeof event.callId === 'string') {
    return { kind: 'tool', id: event.callId, frame: { ...event } };
  }
  if (event.type === 'notice') {
    return { kind: 'status', text: event.message, level: event.level === 'info' ? 'info' : 'warn' };
  }
  // 具名回复帧的形状归本插件的呈现那一侧（`conversation-message.ts`）；这里只读它的正文几格。
  if (isUnknownAgentEvent(event) && event.unknownType === EXTERNAL_SPEECH_FRAME) {
    return textEntry(event);
  }
  return undefined;
}

/**
 * 成员任务 → 派活方的出口。按这次成员任务独有的会话标识登记（`member-<uuid>`，派出之前就定了，
 * 第一帧到达时出口已经在）。
 */
export interface MemberActivityRouter {
  register(memberSessionId: string, key: string, sink: MemberActivitySink): () => void;
  /**
   * 这一帧属于成员任务时交给它的出口并返回 `true`（调用方据此不再推给在线客户端）；不是成员任务
   * 返回 `false`。成员任务但没有出口（例如宿主重启后接着跑的那条）照样返回 `true`：它的过程帧
   * 本就不该上转录顶层。
   */
  route(task: ExternalTask, events: readonly AgentEvent[]): boolean;
}

export function createMemberActivityRouter(): MemberActivityRouter {
  const sinks = new Map<string, { readonly key: string; readonly sink: MemberActivitySink }>();
  return {
    register(memberSessionId, key, sink) {
      const entry = { key, sink };
      sinks.set(memberSessionId, entry);
      return () => {
        if (sinks.get(memberSessionId) === entry) {
          sinks.delete(memberSessionId);
        }
      };
    },
    route(task, events) {
      if (task.origin !== 'member') {
        return false;
      }
      const target = sinks.get(task.sessionId);
      if (target === undefined) {
        return true;
      }
      for (const event of events) {
        const entry = memberActivityOf(event);
        if (entry === undefined) {
          continue;
        }
        try {
          target.sink({ key: target.key, entry });
        } catch {
          // 派活方画不了这一条不影响任务本身。
        }
      }
      return true;
    },
  };
}
