/**
 * 折叠器与 inspect 用例的日志构造件。
 *
 * **直接喂事件数组就是这一层的全部意义**（`topos-observability` design D6）：聚合逻辑
 * 一旦和文件遍历长在一起，「连续天数怎么算」这种真正有内容的判断就只能靠造一棵
 * 临时目录树来测，而那种用例在算错的时候照样绿。
 */
import { TURN_NOTICE_CODES } from '@/loop/types';
import type { RunStatus, Usage } from '@/protocol/events';
import type { SessionEvent, ToolCallRecord } from '@/session/types';
import type { StoredRecord } from '@/store/types';
import type { ToolErrorCode } from '@/tools/types';

/** 把事件数组套上存储层的序号信封。序号从 1 开始、无空洞，与 `StoredRecord` 的约定一致。 */
export function log(...events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, index) => ({ seq: index + 1, value }));
}

/** ISO 时刻 → epoch 毫秒。用例里写 ISO 是为了「这是哪一天」一眼看得出来。 */
export function at(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new Error(`用例写了一个解析不了的时刻：${iso}`);
  }
  return ms;
}

export function usage(counts: Partial<Usage> = {}): Usage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 0,
    wallMs: 0,
    ...counts,
  };
}

/** 轮次留痕。**只有它带 `at`**，所以时间轴只能从它来（design D0）。 */
export function turnStarted(when: number): SessionEvent {
  return {
    type: 'session.notice',
    level: 'info',
    message: '',
    code: TURN_NOTICE_CODES.started,
    at: when,
  };
}

export function turnEnded(when: number): SessionEvent {
  return {
    type: 'session.notice',
    level: 'info',
    message: '',
    code: TURN_NOTICE_CODES.ended,
    at: when,
  };
}

export function userMessage(text: string, when?: number): SessionEvent {
  return when === undefined
    ? { type: 'user.message', text }
    : { type: 'user.message', text, at: when };
}

export function assistantMessage(
  options: {
    readonly reasoning?: string;
    readonly text?: string;
    readonly toolCalls?: readonly ToolCallRecord[];
    readonly at?: number;
    readonly durationMs?: number;
  } = {},
): SessionEvent {
  return { type: 'assistant.message', ...options };
}

export function toolCall(callId: string, name: string, input?: unknown): ToolCallRecord {
  return input === undefined ? { callId, name } : { callId, name, input };
}

export function toolResult(options: {
  readonly callId: string;
  readonly name: string;
  readonly isError?: boolean;
  readonly code?: ToolErrorCode;
  readonly output?: string;
  readonly at?: number;
  readonly durationMs?: number;
}): SessionEvent {
  return { type: 'tool.result', output: '', ...options };
}

export function runModel(runId: string, model: string, profileId?: string): SessionEvent {
  return profileId === undefined
    ? { type: 'run.model', runId, model }
    : { type: 'run.model', runId, model, profileId };
}

export function runSettled(options: {
  readonly runId: string;
  readonly status?: RunStatus;
  readonly usage?: Usage;
  readonly steps?: number;
  readonly errorCode?: string;
  readonly interruptedBy?: string;
  readonly at?: number;
}): SessionEvent {
  const { status = 'ok', steps = 1, ...rest } = options;
  return { type: 'run.settled', status, steps, usage: usage(), ...rest };
}

export function subagentReport(options: {
  readonly subagentId: string;
  readonly expert?: string;
  readonly status?: 'completed' | 'failed' | 'interrupted';
}): SessionEvent {
  const { status = 'completed', ...rest } = options;
  return { type: 'subagent.report', text: '', status, ...rest };
}

/** 一条为派生会话作证的扩展事件（U11）：中性合成 owner，不进模型。 */
export function attestation(derivedSessionId: string): SessionEvent {
  return {
    type: 'extension',
    extType: 'plugin.p_Zml4dHVyZQ.attest',
    payload: {},
    modelProjection: { version: 1, kind: 'none' },
    derivedSessionId,
  };
}
