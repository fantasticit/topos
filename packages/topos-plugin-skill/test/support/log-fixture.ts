/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/observability/log-fixture.ts`）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合，`tsc` 不能。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错。这笔账记在
 * `openspec/changes/topos-pluggable-core/tasks.md` 的「收口后新增的账」里，**还在变大**。
 */
/**
 * 折叠器与 inspect 用例的日志构造件。
 *
 * **直接喂事件数组就是这一层的全部意义**（`topos-observability` design D6）：聚合逻辑
 * 一旦和文件遍历长在一起，「连续天数怎么算」这种真正有内容的判断就只能靠造一棵
 * 临时目录树来测，而那种用例在算错的时候照样绿。
 */
import { TURN_NOTICE_CODES } from '@core/loop/types';
import type { RunStatus, Usage } from '@core/protocol/events';
import type { SessionEvent, ToolCallRecord } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';
import type { ToolErrorCode } from '@core/tools/types';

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
    readonly text?: string;
    readonly toolCalls?: readonly ToolCallRecord[];
    readonly at?: number;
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
