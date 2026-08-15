/**
 * 服务端侧：把一次运行讲成协议帧（design D1）。
 *
 * 命令行默认与运行时同进程，但**两者之间只有帧**。本模块就是那道翻译：
 * 运行往 `channel` 上发事件、问审批，本模块把它们变成帧发出去，
 * 并把回来的应答帧变回一个 `Promise`。
 *
 * 三条不变量写死在这里：
 *
 *  1. **终态必定到达，且恰好到达一次。** 运行体自己发过 `run.finished` 就不再补发；
 *     运行体抛异常、甚至根本没发终态时，本模块合成一条。少发一条，客户端会永远等下去；
 *     多发一条，客户端的冻结判据会被触发两次。
 *  2. **中止是一个帧，不是一个信号量。** 客户端发 `interrupt` 即中止本次运行，
 *     运行体经 `signal` 感知——这条路径与远程传输完全一致，因为它本来就走的是帧。
 *  3. **等应答的那个 Promise 一定会落定。** 运行被中止时，所有在等的请求按
 *     「已取消」落定，而不是「不可用」：通道是有的，是这次运行没了。
 */
import { createServerJournal } from '@topos/core/protocol';
import type {
  AgentEvent,
  AgentRequest,
  ReplyPayload,
  RunStatus,
  ToposError,
  Usage,
} from '@topos/core/protocol';

import type { ServerTransport } from '../transport/types.js';

/** 运行体与外界的全部往来。它不认识帧，也不认识传输。 */
export interface RunChannel {
  emit(event: AgentEvent): void;
  /** 问一个问题并等答复。**一定会落定**（运行被中止时按取消）。 */
  ask(request: AgentRequest): Promise<ReplyPayload>;
  readonly signal: AbortSignal;
}

export interface RunOutcomeFacts {
  readonly status: RunStatus;
  readonly usage: Usage;
  readonly error?: ToposError | undefined;
}

export type RunBody = (channel: RunChannel) => Promise<RunOutcomeFacts>;

export interface ServeRunOptions {
  readonly server: ServerTransport;
  readonly runId: string;
  readonly now?: () => number;
  readonly body: RunBody;
}

const EMPTY_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

/** 运行被中止时，在等的请求按**取消**落定：通道是有的，是这次运行没了。 */
function cancelledReply(request: AgentRequest): ReplyPayload {
  return request.type === 'permission'
    ? { type: 'permission', decision: 'cancelled' }
    : { type: 'input', outcome: 'cancelled' };
}

export async function serveRun(options: ServeRunOptions): Promise<RunOutcomeFacts> {
  const journal = createServerJournal({
    runId: options.runId,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const controller = new AbortController();
  const waiting = new Map<string, (payload: ReplyPayload) => void>();
  let sawTerminal = false;
  let nextRequest = 0;

  const unsubscribe = options.server.onClientFrame((frame) => {
    if (frame.kind === 'reply') {
      waiting.get(frame.id)?.(frame.payload);
      waiting.delete(frame.id);
      return;
    }
    if (frame.kind === 'interrupt') {
      controller.abort(new Error(frame.reason ?? '客户端请求中止'));
      return;
    }
    // 续传：只补发大于 `fromSeq` 的帧，绝不重放已发过的。
    const resumed = journal.resume(frame.fromSeq);
    if (resumed.ok) {
      for (const buffered of resumed.frames) {
        options.server.send(buffered);
      }
    }
  });

  const channel: RunChannel = {
    emit(event: AgentEvent): void {
      if (event.type === 'run.finished') {
        sawTerminal = true;
      }
      options.server.send(journal.event(event));
    },
    ask(request: AgentRequest): Promise<ReplyPayload> {
      nextRequest += 1;
      const id = `${options.runId}-req-${nextRequest}`;
      return new Promise<ReplyPayload>((resolve) => {
        const settle = (payload: ReplyPayload): void => {
          controller.signal.removeEventListener('abort', onAbort);
          resolve(payload);
        };
        const onAbort = (): void => {
          waiting.delete(id);
          settle(cancelledReply(request));
        };
        if (controller.signal.aborted) {
          settle(cancelledReply(request));
          return;
        }
        controller.signal.addEventListener('abort', onAbort, { once: true });
        waiting.set(id, settle);
        options.server.send(journal.request(id, request));
      });
    },
    signal: controller.signal,
  };

  try {
    const facts = await runBody(options.body, channel, controller.signal);
    if (!sawTerminal) {
      channel.emit({
        type: 'run.finished',
        status: facts.status,
        usage: facts.usage,
        ...(facts.error === undefined ? {} : { error: facts.error }),
      });
    }
    return facts;
  } finally {
    unsubscribe();
    // 还在等的请求一个都不许悬着：清理路径上留下永远等待的 awaiter，
    // 进程就退不出去，而现象是"命令行卡住了"。
    controller.abort(new Error(`运行 ${options.runId} 已收尾`));
  }
}

/**
 * 跑运行体，并把它抛出来的任何东西变成一个**终态**。
 *
 * 抛出去等于让客户端永远等下去——那是最难诊断的一类挂起：链路没断、帧也没错，
 * 只是终态永远不来。
 */
async function runBody(
  body: RunBody,
  channel: RunChannel,
  signal: AbortSignal,
): Promise<RunOutcomeFacts> {
  try {
    return await body(channel);
  } catch (error: unknown) {
    if (signal.aborted) {
      return { status: 'interrupted', usage: EMPTY_USAGE };
    }
    return { status: 'error', usage: EMPTY_USAGE, error: toposErrorOf(error) };
  }
}

/**
 * 把任意异常变成结构化错误，**并保留下层已经给出的码**。
 *
 * 这条不是洁癖：`SANDBOX_UNAVAILABLE` 有专属退出码，而它与一般运行错误的差别
 * 就只在这个码上。把它换成本模块的泛化分类，命令行就再也报不出码 5 了
 * （`@topos/core` 的 `ModelError.code` 是 `string` 而非闭合枚举，理由完全相同）。
 */
function toposErrorOf(error: unknown): ToposError {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  return { code: typeof code === 'string' && code !== '' ? code : 'RUN_BODY_FAILED', message };
}
