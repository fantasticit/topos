/**
 * **排队的那几句，客户端看得见吗。**
 *
 * 排队本身一直在发生（`run-queue.ts`），但队列内容既没有身份、也没有任何一条出口：
 * 界面只拿得到一个相位，于是「排队中」点进去什么都没有。这一份守的是把它交出去的
 * 那条路。
 *
 * ## 作用域是本文件最要紧的一条
 *
 * 队列项装的是**用户原文**。宿主有两种投递：`broadcast` 发给所有连着的客户端、
 * 不看它们订阅了哪条会话；`emitFrame` 只发给 `attach` 过这条会话的。队列必须走后者
 * ——否则一条会话里排队的文字会送到从未打开过它的每一个窗口，而没有任何一处说得出
 * 为什么。这条断言因此不是锦上添花，它是这块设计的全部要害。
 *
 * ## 空表与缺席是两件事
 *
 * `attach` 末尾补的那一条快照，队列为空时发的是**空表**（「我确认一项都没有」），
 * 不是不发（「这个后台服务说不出来」）。客户端据这个区别决定要不要把本地那份清干净
 * ——同一条规矩在 `status.pending` 上立过（`types.ts`）。
 */
import { describe, expect, it } from 'vitest';

import type { ToposHost } from '@/host.js';

import { holdDriver, openWorkspace, provisionModel, withHost } from './support.js';

/** 等一个条件成立。**不许「睡 N 毫秒然后直接断言」**（`control/rules/coding-standards.md`）。 */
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

interface QueueEnvelope {
  readonly type: 'queue';
  readonly sessionId: string;
  readonly items: readonly { readonly id: string; readonly text: string; readonly at: number }[];
}

/** 这个监听器收到的所有队列信封，按先后。 */
function queueSink(host: ToposHost, sessionId: string): QueueEnvelope[] {
  const seen: QueueEnvelope[] = [];
  const listener = (envelope: unknown): void => {
    if (
      typeof envelope === 'object' &&
      envelope !== null &&
      (envelope as { type?: unknown }).type === 'queue'
    ) {
      seen.push(envelope as QueueEnvelope);
    }
  };
  host.onEnvelope(listener);
  host.attach(listener, sessionId, 0);
  return seen;
}

/** 最后一条快照里的文本，按队列顺序。 */
function textsOf(seen: readonly QueueEnvelope[]): readonly string[] {
  return (seen[seen.length - 1]?.items ?? []).map((item) => item.text);
}

describe('队列的每一项', () => {
  it('有自己的身份，和一个提交时刻', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);
        await host.submit('s1', '第二句', 'read-only');
        await host.submit('s1', '第三句', 'read-only');

        const queued = host.sessions.queueOf('s1');
        expect(queued.map((item) => item.text)).toEqual(['第二句', '第三句']);
        // 身份必须互不相同：改序、删除、插队全都按它定位。
        expect(new Set(queued.map((item) => item.id)).size).toBe(2);
        // 时刻由宿主给：多个客户端看同一条会话必须看到同一个值。
        expect(queued.every((item) => typeof item.at === 'number')).toBe(true);
        expect((queued[1]?.at ?? 0) >= (queued[0]?.at ?? 0)).toBe(true);

        held.finish('s1');
      },
      { driver: held.driver },
    );
  });
});

describe('队列的投递', () => {
  it('只发给 attach 了这条会话的客户端——队列项装的是用户原文', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        const watchingS1 = queueSink(host, 's1');
        const watchingS2 = queueSink(host, 's2');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);
        await host.submit('s1', '这句话不该被别人看见', 'read-only');

        await waitFor('s1 那侧收到快照', () => textsOf(watchingS1).length === 1);
        expect(textsOf(watchingS1)).toEqual(['这句话不该被别人看见']);
        // 订着另一条会话的窗口一个字都不该收到。
        expect(watchingS2.filter((one) => one.sessionId === 's1')).toEqual([]);

        held.finish('s1');
      },
      { driver: held.driver },
    );
  });

  it('attach 时补一条当前快照；队列为空时补的是空表而不是不发', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);
        await host.submit('s1', '排着的那句', 'read-only');

        // 这个客户端是**后来**才连上的：它没赶上那次入队广播。
        const late = queueSink(host, 's1');
        await waitFor('迟到的客户端拿到快照', () => late.length >= 1);
        expect(textsOf(late)).toEqual(['排着的那句']);

        // 空队列的会话：收到的是空表，客户端据此把本地那份清干净。
        const empty = queueSink(host, 's2');
        await waitFor('空队列也补一条', () => empty.length >= 1);
        expect(textsOf(empty)).toEqual([]);

        held.finish('s1');
      },
      { driver: held.driver },
    );
  });
});
