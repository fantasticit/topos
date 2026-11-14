/**
 * **用户按下的停止，走到线上仍然是「停止」，不是「失败」。**
 *
 * ## 为什么这条要一路验到信封
 *
 * 桌面壳的通知分类器只看状态信封上那两样东西：相位，以及有没有原因。而宿主把
 * `interrupted` 也收敛成一句「运行已中止。」放进原因里——于是用户亲手按下停止、或者
 * 归档一条还活着的会话，弹出来的是一条标题为**「任务失败」**的系统通知：向一个正看着
 * 屏幕的人，报告一件他自己刚做完的事，还报错了名字。
 *
 * 区别的载体只有信封上那一格 `stopped`。它有三段接线（`runWasStopped` 判定、
 * run driver 传下去、`statusEnvelope` 写上去），**任何一段断了，用户看到的都是同一句
 * 假话**，而三段各自的单元用例一条都不会红。所以判据落在**广播出去的那个信封**上。
 *
 * 这里覆盖的是**跑起来之后被停**那条路。「还在排队就被撤下」是另一条：它不经过
 * run driver，相位直接从 `queued` 落回 `idle`，标记由 `run-queue.ts` 那三处自己写，
 * 由 `queue-control.test.ts` 一侧钉住。
 */
import { describe, expect, it } from 'vitest';

import type {
  ModelStreamChunk,
  ModelTransport,
  TransportContext,
  TransportRequest,
} from '@topos/core';

import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

interface TerminalStatus {
  readonly reason?: unknown;
  readonly stopped?: unknown;
  readonly failedUserFrameId?: unknown;
  readonly userFrameId?: string | undefined;
}

/**
 * 一开口就挂住，直到这一轮被掐。
 *
 * `reached` 是这条用例**唯一**的等待条件：只有在模型那一路真的挂住之后按停止，
 * 掐到的才是一次跑着的运行。按固定毫秒数睡一觉不等价——它在慢机器上会在运行还没
 * 起来时就按下去，那时掐的是空气。
 */
function hangingTransport(reached: () => void): ModelTransport {
  return {
    id: 'hanging',
    async *stream(
      _request: TransportRequest,
      context: TransportContext,
    ): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      const { signal } = context;
      if (signal === undefined) {
        throw new Error('这一轮没有中止信号，用例挂不住');
      }
      reached();
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new Error('这一轮已被掐断');
    },
  };
}

/** 一开口就炸：一次**真正的**失败，用来钉住 `stopped` 不是恒为真。 */
function explodingTransport(): ModelTransport {
  return {
    id: 'exploding',
    // eslint-disable-next-line require-yield
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      throw new Error('端点连不上');
    },
  };
}

/** 一句话说完就收工。 */
function sayingTransport(): ModelTransport {
  return {
    id: 'saying',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好了' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 跑一轮，返回**这一轮收尾时那条 `idle` 状态信封**。
 *
 * 等的是「跑起来之后」的那个 `idle`：`attach` 自己会先补一条当前状态，拿它当收尾
 * 会在运行还没开始时就结束等待。
 */
async function terminalStatusOf(
  host: Parameters<Parameters<typeof withHost>[0]>[0],
  sessionId: string,
): Promise<TerminalStatus> {
  let started = false;
  let userFrameId: string | undefined;
  let done = (_status: TerminalStatus): void => undefined;
  const settled = new Promise<TerminalStatus>((resolve) => {
    done = resolve;
  });
  const listener = (envelope: unknown): void => {
    const status = envelope as {
      type?: string;
      sessionId?: string;
      phase?: string;
      reason?: unknown;
      stopped?: unknown;
      failedUserFrameId?: unknown;
      frame?: { runId?: string };
    };
    if (
      status.type === 'frame' &&
      status.sessionId === sessionId &&
      status.frame?.runId?.startsWith('user-')
    ) {
      userFrameId = status.frame.runId;
    }
    if (status.type !== 'status' || status.sessionId !== sessionId) {
      return;
    }
    if (status.phase === 'running') {
      started = true;
    } else if (status.phase === 'idle' && started) {
      done({
        reason: status.reason,
        stopped: status.stopped,
        failedUserFrameId: status.failedUserFrameId,
        userFrameId,
      });
    }
  };
  host.onEnvelope(listener);
  host.attach(listener, sessionId, 0);
  return settled;
}

describe('中止与失败在状态信封上分得开', () => {
  it('用户按停止时信封带上中止标记', async () => {
    let hanging = (): void => undefined;
    const reached = new Promise<void>((resolve) => {
      hanging = resolve;
    });
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('stopped', 'w1');

        const terminal = terminalStatusOf(host, 'stopped');
        await host.submit('stopped', '干点活', 'workspace-write');
        await reached;
        host.interruptSession('stopped');

        expect((await terminal).stopped).toBe(true);
      },
      { transport: hangingTransport(() => hanging()) },
    );
  });

  it('真正失败的那一轮不带中止标记', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('doomed', 'w1');

        const terminal = terminalStatusOf(host, 'doomed');
        await host.submit('doomed', '干点活', 'workspace-write');
        const status = await terminal;

        expect(status.reason).toEqual(expect.any(String));
        expect(status.userFrameId).toEqual(expect.any(String));
        expect(status.failedUserFrameId).toBe(status.userFrameId);
        expect(status.stopped).not.toBe(true);

        const reconnected: AgentEnvelope[] = [];
        await host.attach((envelope) => reconnected.push(envelope), 'doomed');
        expect(reconnected).toContainEqual(
          expect.objectContaining({
            type: 'status',
            phase: 'idle',
            reason: status.reason,
            failedUserFrameId: status.userFrameId,
          }),
        );
      },
      { transport: explodingTransport() },
    );
  });

  it('顺利跑完的那一轮既没有原因也没有中止标记', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('happy', 'w1');

        const terminal = terminalStatusOf(host, 'happy');
        await host.submit('happy', '干点活', 'workspace-write');
        const status = await terminal;

        expect(status.reason).toBe(undefined);
        expect(status.stopped).not.toBe(true);
      },
      { transport: sayingTransport() },
    );
  });
});
