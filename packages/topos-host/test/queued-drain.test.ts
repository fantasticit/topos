/**
 * **一轮跑完之后，队里那些话怎么接上。**
 *
 * ## 缺陷藏在哪一支
 *
 * 同一条会话自己排空这条路整个长在 `run-driver.ts` 收尾的 `finally` 里。它并非
 * 从来没被走到过——`session-model.test.ts` 的「排队的那一句沿用同一个档案」用的是
 * **真** `defaultDriver`（只换传输层），它连发两句、走完整条出队路径。
 *
 * 真正没有人走的是**队里剩着第二项**的那一支：
 *
 *  - 出队之后又走了一次 `host.submit`，而那是要过排队闸的入口。队里只要还剩第二项，
 *    刚出队这一句就被判成「前面还有话没跑」（`hasBacklog`）并 `push` 回**队尾**，
 *    相位落 `queued`。此刻没有人再来泵：唯一的常规触发 `runBudget.release()` 在收尾里
 *    排在出队**之前**，那一刻相位还是 `running`，泵直接跳过这条会话。屏幕上是
 *    「一直排队中」。
 *  - **只压着一句时队列被取空、`hasBacklog` 为假，一切正常**——于是那条真 driver 的
 *    用例一直是绿的，缺陷就藏在它旁边那一支里。
 *
 * ## 这一份怎么守
 *
 * 三层，前两层缺一不可：
 *
 *  - **产线哨兵**（`走真 driver 连发三句`）走**真** `defaultDriver` + 受控端点，
 *    连发三句，断言端点收到的顺序。它同时钉住 `run-driver.ts` 收尾**真的调了**
 *    `drainAfterRun`——下面那些用例做不到这一点：替身 driver 自己调它，等于测试替
 *    产线做了接线，把产线那一行删掉照样全绿（实测）。
 *  - **判据用例**（`一轮跑完之后` / `这一轮正等着用户回话时`）用替身把时序捏在手里，
 *    覆盖真 driver 下不好稳定构造的分支（正等着用户回话时又发一句）。
 *  - **并发哨兵**（`收尾多出来的那一次泵`）钉住上限：收尾这条泵路是新加的，它与同一次
 *    收尾里的 `release()` 落在同一拍，而真正兜住上限的是 `requeueIfFull`。
 *
 * ## 替身与产线的差异（如实记，别当它复刻了全部）
 *
 * 复刻了两处：占预算是同步的、落相位在第一个 `await` 之后（理由见
 * `queued-race.test.ts`）；收尾按 `run-driver.ts` 的 `finally` 次序。
 *
 * **第三处刻意没复刻**：产线 `defaultDriver` 在装配完就返回（真正的运行是
 * `startPreparedAgent` 里那句 `void agent.start(...)`），于是 `dispatching` 在运行
 * 还跑着的时候就被摘掉了；替身则把 driver 的 promise 挂到 `finish()` 为止，
 * `dispatching` 整轮为真。后果是最后一句跑完时替身这边 `hasBacklog()` 仍为真、
 * 多播一次 `queued`，最终靠泵的 `empty` 分支落回 `idle`——产线不走这条路。
 * 这几条用例一个字都不判那一段，但下一个人照抄替身之前该知道这件事。
 */
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { describe, expect, it } from 'vitest';

import type { RunDriver, ToposHost } from '@/host.js';
import { drainAfterRun } from '@/run-queue.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

/** 等一个条件成立。**不许「睡 N 毫秒然后直接断言」**（`rules/coding-standards.md`）。 */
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

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * **受控端点**：第一次调用挂住，直到 `release()`。
 *
 * 不挂住的话第一句可能在后两句提交之前就跑完了，那两句于是不走队列——用例变成
 * 时序赌博（同一条理由在 `session-model.test.ts` 的 `gatedTransport` 上写过一遍）。
 */
function gatedTransport(): ModelTransport & {
  readonly requests: TransportRequest[];
  release(): void;
} {
  const requests: TransportRequest[] = [];
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    id: 'gated',
    requests,
    release: () => {
      open();
    },
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      if (requests.length === 1) {
        await gate;
      }
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 这一次请求里**最后一句用户的话**。
 *
 * 判据落在传输层收到的东西上：那是这一轮真的被跑起来的证据。相位或队列长度只能
 * 说明宿主内部状态，说明不了「它真的轮到了」。
 */
function lastUserTextOf(request: TransportRequest): string {
  const texts = request.messages
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content)
    .flatMap((block) => (block.kind === 'text' ? [block.text] : []));
  return texts[texts.length - 1] ?? '';
}

interface DrainingDriver {
  driver: RunDriver;
  /** 真的交给 driver 跑起来的那几句话，按先后。 */
  started: string[];
  finish: (sessionId: string) => void;
  /** 让当前这一轮弹一次审批卡：相位落 `needs-input` 并停在那儿。 */
  park: (sessionId: string) => void;
  /** 同时挂着的运行数的历史最大值。 */
  peak: () => number;
}

function drainingDriver(): DrainingDriver {
  const started: string[] = [];
  const finishers = new Map<string, () => void>();
  const parkers = new Map<string, () => void>();
  let live = 0;
  let peak = 0;
  return {
    started,
    peak: () => peak,
    finish: (sessionId) => {
      finishers.get(sessionId)?.();
    },
    park: (sessionId) => {
      parkers.get(sessionId)?.();
    },
    driver: async (host: ToposHost, submit) => {
      started.push(submit.text);
      live += 1;
      peak = Math.max(peak, live);
      host.runBudget.acquire();
      // 产线上这里隔着 `requireModel()` / `workspaceOf()` 两次真实 I/O 才落相位。
      await Promise.resolve();
      const runId = `run-${String(started.length)}`;
      host.journalOf(submit.sessionId, runId);
      host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
      host.emitStatus(submit.sessionId, 'running');
      parkers.set(submit.sessionId, () => {
        // 审批卡与 `ask` 都只播这一下，此后没有任何一处把相位设回 `running`。
        host.emitStatus(submit.sessionId, 'needs-input');
      });
      await new Promise<void>((resolve) => {
        /*
         * **每一轮的收尾只认自己那一次。**
         *
         * `finishers` 按 sessionId 存、开跑时覆盖，于是「这条会话的下一轮还没起来」
         * 时调 `finish(它)`，拿到的是**上一轮**那个已经 resolve 过的闭包。少了这道
         * 闸就会静默重放：`live` 减成负数、`release()` 把别人正占着的格子还掉，
         * 后面所有关于并发的断言都建立在一组和现实脱钩的计数上。
         */
        let settled = false;
        finishers.set(submit.sessionId, () => {
          if (settled) {
            return;
          }
          settled = true;
          live -= 1;
          host.runBudget.release();
          host.emitStatus(submit.sessionId, 'idle');
          drainAfterRun(host, submit.sessionId);
          resolve();
        });
      });
    },
  };
}

describe('走真 driver 连发三句', () => {
  it('端点按原顺序收到三句——收尾真的把队里剩下的接上了', async () => {
    const transport = gatedTransport();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        // 第一句被端点挂住，于是后两句**一定**进队列。
        await host.submit('s1', '甲句', 'read-only');
        await waitFor('甲句到端点', () => transport.requests.length === 1);
        await host.submit('s1', '乙句', 'read-only');
        await host.submit('s1', '丙句', 'read-only');

        transport.release();
        await waitFor('三句都到端点', () => transport.requests.length === 3);
        expect(transport.requests.map(lastUserTextOf)).toEqual(['甲句', '乙句', '丙句']);

        await waitFor('全部收场', () => host.sessions.get('s1')?.phase === 'idle');
      },
      { transport },
    );
  });
});

describe('一轮跑完之后', () => {
  it('队里压着的两句按原顺序接着跑，不倒过来也不停住', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);

        // 正跑着，这两句都该进队列——一句都不许直接起第二轮。
        await host.submit('s1', '第二句', 'read-only');
        await host.submit('s1', '第三句', 'read-only');
        expect(held.started).toEqual(['第一句']);

        held.finish('s1');
        await waitFor('第二句接上', () => held.started.length === 2);
        expect(held.started).toEqual(['第一句', '第二句']);

        held.finish('s1');
        await waitFor('第三句接上', () => held.started.length === 3);
        expect(held.started).toEqual(['第一句', '第二句', '第三句']);

        held.finish('s1');
        await waitFor('全部收场', () => host.sessions.get('s1')?.phase === 'idle');
      },
      { driver: held.driver },
    );
  });

  it('只压着一句时同样接得上（这一支今天就是好的，钉住它免得修复把它弄反）', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);
        await host.submit('s1', '第二句', 'read-only');

        held.finish('s1');
        await waitFor('第二句接上', () => held.started.length === 2);
        expect(held.started).toEqual(['第一句', '第二句']);

        held.finish('s1');
        await waitFor('全部收场', () => host.sessions.get('s1')?.phase === 'idle');
      },
      { driver: held.driver },
    );
  });
});

describe('收尾多出来的那一次泵', () => {
  /**
   * **并发上限不能被它撑破。**
   *
   * 泵的入口现在有两个（预算的 `onRelease`、收尾的 `drainAfterRun`），一次
   * `release()` 因此可能在同一拍里引出两轮泵。`pumpQueuedSessions` 自己的
   * 「一次只放一条」纪律挡不住这种情形——真正兜住的是 `requeueIfFull`。
   *
   * 这条不变量此前不在任何一份用例里。它现在成立，但成立的理由是一段同步性
   * （查预算与 `acquire()` 之间没有让步点），而那种东西正是最容易在下一次重构里
   * 被无声破坏的。
   */
  it('同一拍连泵两次也不会让两轮同时跑（上限 1）', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        void host.submit('s1', 's1 第一句', 'read-only');
        await waitFor('s1 跑起来', () => held.started.length === 1);

        // s1 队里压一句（走收尾那个泵），s2 整条排队（走 onRelease 那个泵）。
        await host.submit('s1', 's1 第二句', 'read-only');
        await host.submit('s2', 's2 第一句', 'read-only');
        expect(held.started).toEqual(['s1 第一句']);

        /*
         * 这一次收尾同时喂给 `release()` 与 `drainAfterRun` 两条泵路。
         *
         * **判据写成 `>=` 而不是 `===`**：上限一旦破了，两轮会在同一次微任务清空里
         * 一起起来，`started.length` 从 1 直接跳到 3，5ms 的轮询 tick 插不进去——
         * 严格等值于是永远等不到，用例被超时打死，而那句超时读起来像「少跑了一轮」，
         * 与真相（多跑了一轮）恰好相反。用 `>=` 才能让下面那句 `peak` 成为红的那一行。
         */
        held.finish('s1');
        await waitFor('第二轮起来', () => held.started.length >= 2);
        expect(held.peak()).toBe(1);

        // 第二轮落在哪条会话上由泵决定，两条都收一遍（陈旧的那一次是 no-op）。
        held.finish('s1');
        held.finish('s2');
        await waitFor('三轮都跑过', () => held.started.length >= 3);
        expect(held.peak()).toBe(1);

        held.finish('s1');
        held.finish('s2');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });
});

describe('这一轮正等着用户回话时', () => {
  it('新发的一句进队列，不许在同一条会话上并发第二轮', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);

        // 弹一次审批卡：相位落 `needs-input`，而那一轮**仍然挂在宿主这儿**。
        held.park('s1');
        await waitFor('相位落到等回话', () => host.sessions.get('s1')?.phase === 'needs-input');

        /*
         * **`void` 而不是 `await`**：判据错时这一句会真的起第二轮，而替身 driver 挂着
         * 不返回——`await` 会把整条用例吊死在这里，下面的断言一行都执行不到，失败形态
         * 变成一句指不到问题的 30 秒超时。
         */
        void host.submit('s1', '第二句', 'read-only');
        await waitFor('第二句落进队列', () => host.sessions.hasBacklog('s1'));
        expect(held.started).toEqual(['第一句']);

        held.finish('s1');
        await waitFor('第二句接上', () => held.started.length === 2);
        expect(held.started).toEqual(['第一句', '第二句']);

        held.finish('s1');
        await waitFor('全部收场', () => host.sessions.get('s1')?.phase === 'idle');
      },
      { driver: held.driver },
    );
  });
});
