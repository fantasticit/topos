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
      const idle = new Promise<void>((resolve) => {
        const stop = first.onEnvelope((envelope) => {
          const done = envelope as { type?: string; sessionId?: string; phase?: string };
          if (done.type === 'status' && done.sessionId === 'yesterday' && done.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
      await first.submit('yesterday', '昨天说的那件事', 'workspace-write');
      await idle;
    } finally {
      first.dispose();
    }

    // 新进程：同一个 home，空的内存。
    const second = new ToposHost({ home, homedir: home, env: {} });
    try {
      second.selectWorkspace('w1');
      const listed = await second.listSessions('w1');
      expect(listed.map((one) => one.sessionId)).toContain('yesterday');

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
});
