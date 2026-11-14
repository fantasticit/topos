/**
 * **端到端：说一轮话 → 关掉进程 → 重开 → 那轮话还在。**
 *
 * 这条跨越两端：一端是运行时**有没有把这轮对话写进会话日志**，另一端是新进程
 * **读不读得回来**。分开测各自都能全绿而用户照样看到空白——只要中间那个衔接是断的。
 * 用户报的正是这个现象：会话列表里列着两条，点进去一片空白。
 *
 * 「重开」这里用的是**同一个 home 上新建一个 `ToposHost`**：会话表是纯内存的，
 * 新实例的内存里一帧都没有，这与重启进程是同一个状态。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { REPLAY_NOTICE_CODES, runScopedReplayFrameOf } from '@topos/core/protocol';

import { decodeInnerServerFrame } from '@/envelope.js';
import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, tempHome } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 不联网的端点：回一句固定的话就收工。 */
function sayingTransport(text: string): ModelTransport {
  return {
    id: 'saying',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function submitAndWait(host: ToposHost, sessionId: string, text: string): Promise<void> {
  const idle = new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const done = envelope as { type?: string; sessionId?: string; phase?: string };
      if (done.type === 'status' && done.sessionId === sessionId && done.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
  await host.submit(sessionId, text, 'workspace-write');
  await idle;
}

function userTurnsOf(seen: readonly unknown[]): readonly string[] {
  return seen.flatMap((envelope) => {
    const body = envelope as { frame?: unknown; frames?: readonly unknown[] };
    return [...(body.frame === undefined ? [] : [body.frame]), ...(body.frames ?? [])].flatMap(
      (frame) => {
        const decoded = decodeInnerServerFrame(frame);
        if (!decoded.ok || decoded.frame.kind !== 'event') {
          return [];
        }
        const wireEvent = decoded.frame.event;
        const event = runScopedReplayFrameOf(wireEvent)?.event ?? wireEvent;
        return event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user
          ? [event.message]
          : [];
      },
    );
  });
}

describe('重启之后', () => {
  it('点开昨天那个会话，看得见当初的一问一答', async () => {
    const home = await tempHome();
    const first = new ToposHost({
      home,
      homedir: home,
      env: {},
      transport: sayingTransport('那件事我记得'),
    });
    try {
      await openWorkspace(first);
      await provisionModel(first);
      await first.createSession('yesterday', 'w1');
      /*
       * **等这一轮真的跑完再关进程。**
       *
       * `submit` 只负责把活派出去（driver 里是 `void agent.start(...)`），它返回时
       * run 往往刚开始。不等就 dispose，测的就成了"半路掐断能不能恢复"——那是另一件事。
       * 等的是 `idle` 状态这个**条件**，不是一个拍脑袋的毫秒数。
       */
      await submitAndWait(first, 'yesterday', '昨天说的那件事');
    } finally {
      first.dispose();
    }

    // 新进程：同一个 home，空的内存。
    const second = new ToposHost({ home, homedir: home, env: {} });
    try {
      second.selectWorkspace('w1');
      const listed = await second.listSessions('w1');
      expect(listed.find((one) => one.sessionId === 'yesterday')).toMatchObject({
        phase: 'idle',
        statusRevision: 0,
      });

      const seen: unknown[] = [];
      second.attach((envelope) => seen.push(envelope), 'yesterday', 0);
      await second.replayHistory((envelope) => seen.push(envelope), 'yesterday');

      const text = seen.map((envelope) => JSON.stringify(envelope)).join('');
      // 用户问的那句：日志里有 `user.message`，投影成带码的提示，界面据此画回用户那一轮。
      expect(text).toContain('昨天说的那件事');
      // 模型答的那句：日志里有 `assistant.message`。少了它，恢复出来的历史只有半边。
      expect(text).toContain('那件事我记得');
    } finally {
      second.dispose();
    }
  });

  it('历史会话在新进程续写后再次打开，最初与后续的用户消息都在且顺序不变', async () => {
    const home = await tempHome();
    const first = new ToposHost({
      home,
      homedir: home,
      env: {},
      transport: sayingTransport('最初回答'),
    });
    try {
      await openWorkspace(first);
      await provisionModel(first);
      await first.createSession('continued', 'w1');
      await submitAndWait(first, 'continued', '最初问题');
    } finally {
      first.dispose();
    }

    const second = new ToposHost({
      home,
      homedir: home,
      env: {},
      transport: sayingTransport('后续回答'),
    });
    try {
      second.selectWorkspace('w1');
      await submitAndWait(second, 'continued', '后续问题');

      const seen: unknown[] = [];
      const listener = (envelope: unknown): void => {
        seen.push(envelope);
      };
      // 生产路径必须先补重启前的日志，再接上本进程的内存帧。
      await second.replayHistory(listener as never, 'continued');
      second.attach(listener as never, 'continued', 0);

      expect(userTurnsOf(seen)).toEqual(['最初问题', '后续问题']);
    } finally {
      second.dispose();
    }
  });

  it('首次接管尚未读完历史时，同一会话的下一次接管必须等待', async () => {
    const home = await tempHome();
    const first = new ToposHost({
      home,
      homedir: home,
      env: {},
      transport: sayingTransport('初始回答'),
    });
    try {
      await openWorkspace(first);
      await provisionModel(first);
      await first.createSession('concurrent-adoption', 'w1');
      await submitAndWait(first, 'concurrent-adoption', '初始问题');
    } finally {
      first.dispose();
    }

    const second = new ToposHost({ home, homedir: home, env: {} });
    try {
      second.selectWorkspace('w1');
      const workspace = await second.workspaceOf('w1');
      const originalRead = workspace.events.read.bind(workspace.events);
      let releaseRead = (): void => undefined;
      let announceRead = (): void => undefined;
      const readReleased = new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      const readStarted = new Promise<void>((resolve) => {
        announceRead = resolve;
      });
      workspace.events.read = (stream, fromSeq) => {
        const source = originalRead(stream, fromSeq);
        return {
          async *[Symbol.asyncIterator]() {
            announceRead();
            await readReleased;
            yield* source;
          },
        };
      };

      const adopt = (
        second as unknown as {
          adoptIfOnDisk(sessionId: string): Promise<void>;
        }
      ).adoptIfOnDisk.bind(second);
      const firstAdoption = adopt('concurrent-adoption');
      await readStarted;

      let concurrentFinished = false;
      const concurrentAdoption = adopt('concurrent-adoption').then(() => {
        concurrentFinished = true;
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(concurrentFinished).toBe(false);
      releaseRead();
      await Promise.all([firstAdoption, concurrentAdoption]);
    } finally {
      second.dispose();
    }
  });
});
