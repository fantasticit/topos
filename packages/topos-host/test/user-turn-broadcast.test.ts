/**
 * **用户说的那一句，什么时候出现在别人屏幕上。**
 *
 * ## 背景：这一帧一直存在，只是刻意不发
 *
 * 协议里没有"用户消息"这种 agent 事件。`userTurnFrame`（`session-frames.ts`）在
 * **「这一轮真的要跑了」**那一刻把它记进内存帧表，形状与日志投影出来的完全相同，
 * 但**不广播**——那份文件头写着理由：此刻在线的客户端正是"已经自己画过一行"的那些
 * （`live-state.ts` 的 `local-user`），补一帧过去就是两条一模一样的气泡并排。
 *
 * ## 为什么现在要发
 *
 * 排队中的句子**不再走本地乐观画行**（它们进队列条，不进对话流）。于是对它们而言，
 * 「客户端已经自己画过一行」这个前提消失了：不发，那一句轮到它执行时在屏幕上就
 * **永远不会出现**。
 *
 * 位置正好：它的调用点卡在排队早返回**之后**、driver **之前**——排着的那一句
 * 要等下一次放行才走到这里。所以不需要发明任何新字段来说"这一项开跑了"。
 *
 * ## 两条边界
 *
 *  - **排着的时候不发。** 那一句还没轮到它，它此刻的位置是队列条。
 *  - **按会话作用域发。** 与 `frame` 同一条规矩：用户原文不发给没订这条会话的窗口。
 */
import { describe, expect, it } from 'vitest';

import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';

import type { ToposHost } from '@/host.js';

import { drainingDriver, openWorkspace, provisionModel, withHost } from './support.js';

async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 5_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

/** 这个监听器收到的用户轮次帧里的原文，按先后。 */
function userTurnSink(host: ToposHost, sessionId: string): { text: string; at?: number }[] {
  const seen: { text: string; at?: number }[] = [];
  const listener = (envelope: unknown): void => {
    const body = envelope as {
      type?: unknown;
      frame?: { event?: { code?: unknown; message?: unknown; at?: unknown } };
    };
    if (body.type === 'frame' && body.frame?.event?.code === REPLAY_NOTICE_CODES.user) {
      seen.push({
        text: String(body.frame.event.message ?? ''),
        ...(typeof body.frame.event.at === 'number' ? { at: body.frame.event.at } : {}),
      });
    }
  };
  host.onEnvelope(listener);
  host.attach(listener, sessionId, 0);
  return seen;
}

describe('用户那一轮', () => {
  it('真的开跑时发出去——排着的那一句在轮到它之前不发', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        const seen = userTurnSink(host, 's1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句发出去', () => seen.length === 1);
        expect(seen[0]?.text).toBe('第一句');
        expect(seen[0]?.at).toEqual(expect.any(Number));
        await waitFor('第一轮驱动就绪', () => host.sessions.get('s1')?.phase === 'running');

        // 这一句进队列：它还没轮到，屏幕上该出现的是队列条，不是对话流。
        await host.submit('s1', '第二句', 'read-only');
        expect(seen.map((item) => item.text)).toEqual(['第一句']);

        // 轮到它了才发。
        held.finish('s1');
        await waitFor('第二句轮到了', () => seen.length === 2);
        expect(seen.map((item) => item.text)).toEqual(['第一句', '第二句']);
        expect(seen[1]?.at).toEqual(expect.any(Number));
        await waitFor('第二轮驱动就绪', () => host.sessions.get('s1')?.phase === 'running');

        held.finish('s1');
      },
      { driver: held.driver },
    );
  });

  it('只发给订着这条会话的窗口——那是用户原文', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');
        const watchingS1 = userTurnSink(host, 's1');
        const watchingS2 = userTurnSink(host, 's2');

        void host.submit('s1', '这句话不该被别人看见', 'read-only');
        await waitFor('s1 那侧收到', () => watchingS1.length === 1);
        expect(watchingS2).toEqual([]);
        await waitFor('驱动就绪', () => host.sessions.get('s1')?.phase === 'running');

        held.finish('s1');
      },
      { driver: held.driver },
    );
  });
});
