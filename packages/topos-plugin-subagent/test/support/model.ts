/*
 * **core 的夹具的一份副本**（源头：`packages/topos-core/test/`）。
 *
 * 为什么是副本而不是引过去：core 的夹具用 `@/` 指自己的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（运行时按别名换路径），
 * `tsc` 不能：类型检查里 `@/store` 会解析到本包，当场一堆"没有这个导出"。
 *
 * **代价如实说**：源头变了这份副本会漂移，而没有任何东西会报错——它甚至可能继续绿着，
 * 只是测的不再是生产里那条链。正确的收口是把这类夹具下沉成一个可发布的测试工具包；
 * 在那之前，改 core 的组合根或它的夹具时要顺手看一眼这里。这笔账记在
 * `openspec/changes/topos-pluggable-core/tasks.md` 的「收口后新增的账」里，**还在变大**。
 */
/**
 * 模型客户端测试的公共替身。
 *
 * **假传输层不联网**：它按脚本吐分块或抛错，每次尝试消费脚本里的下一项，
 * 脚本用尽后重复最后一项（"一直失败"的场景因此不必写五遍）。
 * 真实端点的冒烟属 tasks 7.2，不在单测里做。
 */
import type { AgentEvent, MessageChannel } from '@core/protocol/events';
import type {
  ModelCallResponse,
  ModelEventSink,
  ModelStreamChunk,
  ModelTelemetrySink,
  ModelTransport,
  ModelUsage,
  TransportRequest,
} from '@core/model/types';
import { deriveMessages } from '@core/session/derive';
import type { ModelMessage, SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';

/** 把事件数组当成"已落盘的一段流"投影成模型历史——与真实路径同一个投影函数。 */
export function messagesOf(
  events: readonly SessionEvent[],
  sessionId = 'sess-fake',
): readonly ModelMessage[] {
  const records: readonly StoredRecord<SessionEvent>[] = events.map((value, offset) => ({
    seq: offset + 1,
    value,
  }));
  return deriveMessages(sessionId, records).messages;
}

/** 四项俱全的用量。测"缺项报错"时**故意**绕开它，直接给残缺对象。 */
export function usage(overrides: Partial<ModelUsage> = {}): ModelUsage {
  return {
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...overrides,
  };
}

export interface ScriptedAttempt {
  /** 流式：按序吐出的分块。 */
  readonly chunks?: readonly ModelStreamChunk[];
  /** 非流式：整体响应。 */
  readonly response?: ModelCallResponse;
  /** 吐完 chunks（或替代 response）后抛出的东西——流中途断开就靠它。 */
  readonly throws?: unknown;
  /** 每吐完一块回调一次，用来断言"回复完成之前宿主就收到了增量"。 */
  readonly observe?: (chunkIndex: number) => void;
}

export interface FakeTransportOptions {
  readonly attempts: readonly ScriptedAttempt[];
  readonly id?: string;
  /** false 表示端点根本没有流式接口。 */
  readonly streaming?: boolean;
  /** false 表示端点没有非流式接口（用于"两条路都不通"）。 */
  readonly nonStreaming?: boolean;
}

export interface FakeTransport extends ModelTransport {
  /** 收到的每一次传输层请求，按序。断言"第二次是不是降级成非流式"用它。 */
  readonly requests: readonly TransportRequest[];
}

export function createFakeTransport(options: FakeTransportOptions): FakeTransport {
  const requests: TransportRequest[] = [];
  let cursor = 0;

  const nextAttempt = (): ScriptedAttempt => {
    const attempt = options.attempts[Math.min(cursor, options.attempts.length - 1)] ?? {};
    cursor += 1;
    return attempt;
  };

  const transport: {
    id: string;
    requests: TransportRequest[];
    stream?: ModelTransport['stream'];
    complete?: ModelTransport['complete'];
  } = { id: options.id ?? 'fake', requests };

  if (options.streaming !== false) {
    transport.stream = async function* stream(request: TransportRequest) {
      requests.push(request);
      const attempt = nextAttempt();
      const chunks = attempt.chunks ?? [];
      for (let index = 0; index < chunks.length; index += 1) {
        yield chunks[index] as ModelStreamChunk;
        attempt.observe?.(index);
      }
      if (attempt.throws !== undefined) {
        throw attempt.throws;
      }
    };
  }

  if (options.nonStreaming !== false) {
    transport.complete = async (request: TransportRequest): Promise<ModelCallResponse> => {
      requests.push(request);
      const attempt = nextAttempt();
      if (attempt.throws !== undefined) {
        throw attempt.throws;
      }
      return attempt.response ?? {};
    };
  }

  return transport as FakeTransport;
}

export interface EventCollector {
  readonly sink: ModelEventSink;
  readonly events: readonly AgentEvent[];
  /** 某个通道上宿主实际收到的全部文本，按到达顺序拼接。 */
  deliveredText(channel: MessageChannel): string;
  /** 某个通道上的增量条数。 */
  deltaCount(channel: MessageChannel): number;
}

export function collectEvents(): EventCollector {
  const events: AgentEvent[] = [];
  const deltas = (channel: MessageChannel): string[] =>
    events
      .filter((event) => event.type === 'message.delta' && event.channel === channel)
      .map((event) => (event as { text: string }).text);

  return {
    sink: (event) => {
      events.push(event);
    },
    events,
    deliveredText: (channel) => deltas(channel).join(''),
    deltaCount: (channel) => deltas(channel).length,
  };
}

export interface TelemetryCollector {
  readonly sink: ModelTelemetrySink;
  readonly records: readonly Readonly<Record<string, string | number>>[];
  /** 最后一条上报；一次调用只上报一条，取它即可。 */
  last(): Readonly<Record<string, string | number>>;
}

export function collectTelemetry(): TelemetryCollector {
  const records: Readonly<Record<string, string | number>>[] = [];
  return {
    sink: (fields) => {
      records.push(fields);
    },
    records,
    last: () => records[records.length - 1] ?? {},
  };
}

/** 记录每次退避时长的假睡眠——单测不真的等。 */
export function recordingSleep(): { sleep: (ms: number) => Promise<void>; delays: number[] } {
  const delays: number[] = [];
  return {
    delays,
    sleep: async (ms: number) => {
      delays.push(ms);
    },
  };
}
