/**
 * 压缩用例的共用装置。
 *
 * 三件东西：临时会话日志、**可注入写入故障**的 store 包装、以及模型客户端替身。
 * 故障注入放在 store 这一层而不是给实现开一个测试钩子——钩子只能证明"实现愿意在
 * 我要求的地方停下来"，而崩溃是不打招呼的；从 store 层掐断，任何写入顺序的实现
 * 都会在同一个物理位置被打断，用例因此能真正区分先写摘要还是先写结束标记。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { ModelClient, ModelCallRequest } from '@topos/core';
import { openSessionLog, type SessionLog } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import { createLocalEventStore } from '@topos/core/testing';
import type { AppendResult, EventStore, StoredRecord, StreamId } from '@topos/core';

export interface TempSession {
  readonly log: SessionLog;
  readonly store: EventStore<SessionEvent>;
  cleanup(): Promise<void>;
}

/** 开一份落在临时目录里的真会话日志。用真 store 而不是内存假货：序号发放与跨批次读取都是被测行为的一部分。 */
export async function openTempSession(
  sessionId = 'sess-1',
  wrap?: (inner: EventStore<SessionEvent>) => EventStore<SessionEvent>,
): Promise<TempSession> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-compaction-'));
  const inner = createLocalEventStore<SessionEvent>({ root });
  const store = wrap === undefined ? inner : wrap(inner);
  return {
    log: openSessionLog({ store, sessionId }),
    store,
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** 写入故障注入：命中谓词的那一批 append 直接抛，且**什么都不写**（模拟进程在那一刻死掉）。 */
export function failingOn(
  matches: (batch: readonly SessionEvent[]) => boolean,
  message = '模拟写入故障',
): (inner: EventStore<SessionEvent>) => EventStore<SessionEvent> {
  const assertWritable = (records: readonly SessionEvent[]): void => {
    if (matches(records)) {
      throw new Error(message);
    }
  };
  return (inner) => {
    const appendIfTail = inner.appendIfTail;
    const withStreamPublicationLease = inner.withStreamPublicationLease;
    const drop = inner.drop;
    return {
      ...(withStreamPublicationLease === undefined
        ? {}
        : {
            withStreamPublicationLease: <R>(stream: StreamId, task: () => Promise<R>) =>
              inner.withStreamPublicationLease!(stream, task),
          }),
      async append(stream: StreamId, records: readonly SessionEvent[]): Promise<AppendResult> {
        assertWritable(records);
        return inner.append(stream, records);
      },
      ...(appendIfTail === undefined
        ? {}
        : {
            async appendIfTail(
              stream: StreamId,
              expectedTail: number,
              records: readonly SessionEvent[],
            ): Promise<AppendResult> {
              assertWritable(records);
              return inner.appendIfTail!(stream, expectedTail, records);
            },
          }),
      read: (stream: StreamId, fromSeq?: number) => inner.read(stream, fromSeq),
      segments: (stream: StreamId) => inner.segments(stream),
      lastSeq: (stream: StreamId) => inner.lastSeq(stream),
      ...(drop === undefined ? {} : { drop: (stream: StreamId) => inner.drop!(stream) }),
    };
  };
}

/** 一条事件的「类型」：扩展事件取它自己的线上类型，其余取平台类型。 */
export function typeOf(event: SessionEvent): string {
  return event.type === 'extension' ? event.extType : event.type;
}

/** 批次里含某类事件（扩展事件按自己的线上类型比）。 */
export function contains(type: string) {
  return (batch: readonly SessionEvent[]): boolean => batch.some((event) => typeOf(event) === type);
}

/** 这两个类型不在 core 的公开面上，从公开的 `ModelClient.call` 签名取。 */
type ModelCallOptions = Parameters<ModelClient['call']>[1];
type ModelCallOutcome = Awaited<ReturnType<ModelClient['call']>>;

export interface FakeModelCall {
  readonly request: ModelCallRequest;
  readonly options: ModelCallOptions | undefined;
}

export interface FakeModelClient extends ModelClient {
  readonly calls: readonly FakeModelCall[];
}

export interface FakeModelOptions {
  /** 依次返回的文本；用完后重复最后一条。 */
  readonly texts?: readonly string[];
  /** 置位则每次调用都抛这个错误。 */
  readonly fails?: Error;
  /** 调用时的副作用（用来在"生成摘要期间"再发起一次压缩）。 */
  readonly onCall?: (request: ModelCallRequest) => Promise<void> | void;
}

/**
 * 模型客户端替身。**绝不联网**：本包的模型接缝就是 `ModelClient`，
 * 压缩只认这个接口，因此替身与真实客户端在压缩看来没有区别。
 */
export function createFakeModelClient(options: FakeModelOptions = {}): FakeModelClient {
  const calls: FakeModelCall[] = [];
  return {
    calls,
    async call(
      request: ModelCallRequest,
      callOptions?: ModelCallOptions,
    ): Promise<ModelCallOutcome> {
      calls.push({ request, options: callOptions });
      await options.onCall?.(request);
      if (options.fails !== undefined) {
        throw options.fails;
      }
      const texts = options.texts ?? ['这是摘要正文。'];
      const text = texts[Math.min(calls.length - 1, texts.length - 1)] ?? '';
      return {
        result: {
          messageId: `msg-${calls.length}`,
          text,
          reasoning: '',
          toolCalls: [],
          stopReason: 'end_turn',
          rawStopReason: undefined,
          usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
        },
        attempts: 1,
        streamed: true,
        cacheApplied: false,
        retries: [],
        degradations: [],
      };
    },
  };
}

/**
 * 一段典型历史：系统提示词、两轮对话、一次完整的工具调用与结果。
 * 序号 1..7，其中 4 与 5 是一对不能被拆开的调用/结果。
 */
export const SEED_HISTORY: readonly SessionEvent[] = [
  { type: 'session.started', sessionId: 'sess-1', cwd: '/w' },
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '把超时改成 30 秒' },
  {
    type: 'assistant.message',
    text: '我先读一下配置。',
    toolCalls: [{ callId: 'c1', name: 'read_file', input: { path: 'config.json' } }],
  },
  { type: 'tool.result', callId: 'c1', name: 'read_file', output: '{"timeoutMs":5000}' },
  { type: 'assistant.message', text: '已改为 30000 毫秒。' },
  { type: 'user.message', text: '再跑一下测试' },
];

export async function seedHistory(log: SessionLog): Promise<void> {
  await log.append(SEED_HISTORY);
}

/** 日志里的事件类型序列，用来一眼看清写了什么、按什么顺序写的。 */
export async function eventTypes(log: SessionLog): Promise<string[]> {
  return (await log.records()).map((record) => typeOf(record.value));
}

export async function recordsOf(log: SessionLog): Promise<readonly StoredRecord<SessionEvent>[]> {
  return log.records();
}
