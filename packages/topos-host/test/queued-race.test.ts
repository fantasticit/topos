/**
 * **放行排队会话时的竞态**：同一条会话不许被放行两次。
 *
 * ## 为什么另起一份，而不是并进 `queued-resume.test.ts`
 *
 * 那一份用的是 `holdDriver`，而那个替身**同步**落相位（`support.ts` 里 `acquire()`
 * 紧接着 `setPhase('running')`，中间没有 `await`）。产线上不是这样：`defaultDriver`
 * 的 `acquire()` 是同步的，而 `setPhase('running')` 在 `startRun` 里、隔着
 * `await host.requireModel(...)`。**替身比产线更严格，于是把这段窗口关掉了**——
 * 三条绿用例守着的那个不变量，在真实次序下根本不成立。
 *
 * 本文件因此自带一个**复刻产线次序**的 driver：占预算是同步的，落相位在第一个
 * `await` 之后。它不是"更假的替身"，它是把那段真实存在的 I/O 窗口摆回来。
 *
 * ## 窗口里会发生什么
 *
 * 放行是「出队 + 交给 `submit`」，而 `submit` 要跨好几个 `await` 才走到 driver。
 * 在它落到 `running` 之前，这条会话的相位仍是 `queued`、预算也还没被占——于是
 * **下一次「腾出一格」的通知会把同一条会话再放行一次**（缺省上限是 4，两条运行
 * 同拍收场是常态）。两轮就此并发跑在同一条会话上，而会话日志、上下文与写锁
 * 全都假定一条会话一次只跑一轮。
 */
import { describe, expect, it } from 'vitest';

import { EMPTY_MODEL_DOC } from '@topos/core';

import type { RunDriver, ToposHost } from '@/host.js';
import { mutateModelDoc } from '@/model-doc.js';
import { enqueueIfBusy } from '@/run-queue.js';
import { createSessionTable } from '@/session-table.js';
import type { QueuedInput } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

/**
 * 一份最小的排队提交。档位取最窄的一档——这几条用例一个字都不判它。
 *
 * `id` 取自文本、`at` 固定为 0：这几条守的是**放行时序**，身份与时刻只要存在且稳定
 * 就够了；用真时钟只会让失败信息里多出一个每次都不同的数字。
 */
const queuedInput = (text: string): QueuedInput => ({
  id: `queued-${text}`,
  at: 0,
  text,
  sandboxMode: 'read-only',
});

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

/**
 * 复刻产线那一份的次序：**占预算同步、落相位在一个 `await` 之后**。
 *
 * 那个 `await` 代表 `defaultDriver` 里的 `requireModel()` / `workspaceOf()` ——
 * 真实运行里它们是磁盘与网络，这里只要有一次微任务让步就够把窗口暴露出来。
 */
function racingDriver(): {
  driver: RunDriver;
  started: string[];
  finish: (sessionId: string) => void;
} {
  const started: string[] = [];
  const finishers = new Map<string, () => void>();
  return {
    started,
    finish: (sessionId) => {
      finishers.get(sessionId)?.();
    },
    driver: async (host: ToposHost, submit) => {
      started.push(submit.sessionId);
      host.runBudget.acquire(submit.budgetLease);
      // 产线上这里隔着两次真实 I/O 才落相位。
      await Promise.resolve();
      const runId = `run-${String(started.length)}`;
      host.journalOf(submit.sessionId, runId);
      host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
      host.emitStatus(submit.sessionId, 'running');
      await new Promise<void>((resolve) => {
        finishers.set(submit.sessionId, () => {
          host.runBudget.release(submit.budgetLease);
          host.emitStatus(submit.sessionId, 'idle');
          resolve();
        });
      });
    },
  };
}

describe('放行排队的会话', () => {
  it('两格同时腾出来时，同一条会话只被放行一次', async () => {
    const race = racingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        for (const id of ['s1', 's2', 's3']) {
          await host.createSession(id, 'w1');
        }

        void host.submit('s1', '甲', 'read-only');
        void host.submit('s2', '乙', 'read-only');
        await waitFor('两格占满', () => race.started.length === 2);

        // 排队的这条**连发两句**：队里两条，相位「排队中」。
        await host.submit('s3', '丙一', 'read-only');
        await host.submit('s3', '丙二', 'read-only');
        expect(host.sessions.get('s3')?.phase).toBe('queued');

        // 两条运行同拍收场——两次「腾出一格」的通知连着来。
        race.finish('s1');
        race.finish('s2');

        /*
         * **判据是队列，不是"最后跑了几轮"。**
         *
         * 这两句之间没有 `await`，所以两次放行都已经发生完了。第二句这时**必须还在
         * 队里**：它被取走就意味着同一条会话被派发了两次。
         *
         * 不断言"最终只跑了一轮"，是因为那个结果取决于两条派发谁先走完 `submit`
         * 前面那几个 `await`——第一条只要抢先落到 `running`，第二条就会被
         * `enqueueIfBusy` 重新塞回队里，于是并发**恰好没发生**。那是一次侥幸，
         * 不是一条不变量：产线上 `defaultDriver` 落相位之前还隔着一次读盘
         *（`requireModel`），谁先谁后没有任何东西保证。
         *
         * 而队列被取空这件事本身就已经是故障：在这段窗口里用户按停止，
         * `clearQueue` 看到的是一个空队列——它会报"没有可撤的"，相位不落回，
         * 而那句话随后照样跑起来。
         */
        expect(host.sessions.get('s3')?.inputQueue.map((one) => one.text)).toEqual(['丙二']);

        await waitFor('排队的那条被放行', () => race.started.includes('s3'));
        await new Promise((resolve) => setTimeout(resolve, 30));

        // **一条会话一次只跑一轮**：第二句要等第一轮收场，不许并发。
        expect(race.started.filter((one) => one === 's3')).toHaveLength(1);
        expect(host.runBudget.active).toBeLessThanOrEqual(2);
      },
      { driver: race.driver, maxConcurrentRuns: 2 },
    );
  });

  /**
   * **放行没成的时候，也得有人接着泵。**
   *
   * 放行出去的那一句若在**走到 driver 之前**就抛（模型档案被删、工作区被移走、
   * 会话锁被别人握着），预算一格都没被占，也就不会有人 `release()`——而那是唯一的泵。
   * 少了这一次补泵，其余排队的会话就此永远等下去：正是这一整块要修的那个现象，
   * 只不过换了个入口进来。
   */
  it('放行的那一句当场失败之后，后面排队的照样轮得到', async () => {
    const race = racingDriver();
    /**
     * 「乙」那条**在占预算之前就抛**——这正是关键：一格都没被占，也就不会有人还格子，
     * 而还格子是唯一的泵。产线上对应的是模型档案在这中间被删了、工作区被移走了、
     * 会话锁被别的进程握着这几种。
     */
    const flaky: RunDriver = async (host, submit) => {
      if (submit.text === '乙') {
        throw new Error('这一次没能起来');
      }
      await race.driver(host, submit);
    };
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        for (const id of ['s1', 's2', 's3']) {
          await host.createSession(id, 'w1');
        }

        void host.submit('s1', '甲', 'read-only');
        await waitFor('占满那一格', () => race.started.length === 1);
        await host.submit('s2', '乙', 'read-only');
        await host.submit('s3', '丙', 'read-only');

        race.finish('s1');

        // 「乙」放行失败，但队列不能就此停摆——「丙」仍然要轮得到。
        await waitFor('后面那条轮到了', () => race.started.includes('s3'));
        expect(race.started).toContain('s3');
      },
      { driver: flaky, maxConcurrentRuns: 1 },
    );
  });

  /**
   * **失败发生在 driver 被调用之前时，只剩收尾那一次泵能救场。**
   *
   * 上一条走的是"driver 抛"，而那条路上 `dispatchInput` 的 catch 会顺带泵一次
   * （那条会话此刻还挂着「派发中」，`hasBacklog` 因此为真）。真正只有 `finally`
   * 兜得住的是**更早的失败**：`requireModel` 就抛——模型档案在这中间被删了。
   * 那时 `dispatchInput` 的 try 还没进去，catch 一次都不执行。
   *
   * 判据取"后面那条被动过"（相位从「排队中」变成失败），而不是"它跑起来了"：
   * 档案已经没了，谁也跑不起来——**能不能轮到它**才是这一条要守的东西。
   */
  it('放行时模型档案没了，后面排队的那条也不会就此卡住', async () => {
    const race = racingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        for (const id of ['s1', 's2', 's3']) {
          await host.createSession(id, 'w1');
        }

        void host.submit('s1', '甲', 'read-only');
        await waitFor('占满那一格', () => race.started.length === 1);
        await host.submit('s2', '乙', 'read-only');
        await host.submit('s3', '丙', 'read-only');

        // 排着队的时候档案被删了：放行时会在解析档案那一步就抛。
        await mutateModelDoc(host.process.docs, () => ({
          doc: EMPTY_MODEL_DOC,
          result: undefined,
        }));
        race.finish('s1');

        await waitFor('后面那条也被处置了', () => host.sessions.get('s3')?.phase !== 'queued');
        expect(host.sessions.get('s3')?.phase).toBe('error');
      },
      { driver: race.driver, maxConcurrentRuns: 1 },
    );
  });

  /**
   * **这一轮没起来，队里压着的那句不许跟着沉掉。**
   *
   * 真实形态：用户发第一句，装配阶段（打开工作区、装能力块、探沙箱）耗时可观，他在
   * 这期间又发了第二句（相位已经是 `running`，于是入队），随后装配抛错。两个出队点
   * 这时都够不着那一句——收尾属于一次根本没起来的运行；泵只认 `queued`，而这条会话
   * 刚被落回 `idle`。它会一直躺在队里，直到这条会话**下一轮成功运行收场**时突然
   * 冒出来跑一遍，而用户那时早就忘了自己说过那句话。
   */
  it('装配抛错时，队里压着的那句交回给泵而不是搁浅', async () => {
    const race = racingDriver();
    const flaky: RunDriver = async (host, submit) => {
      // **按内容判，不按"第几次"**：两条提交谁先走完前置的读盘没有任何东西保证，
      // 按次序判会让这条用例时红时绿。
      if (submit.text === '第一句') {
        /*
         * 复刻产线次序：**相位先落成 `running`，装配才抛**。中间那段等待代表的是
         * 真实的装配耗时（打开工作区、装能力块、探沙箱）——用户正是在这段时间里
         * 发出了第二句。收尾那一句 `idle` 复刻 `defaultDriver` 的 `reportUnstarted`。
         */
        host.runBudget.acquire(submit.budgetLease);
        host.sessions.setPhase(submit.sessionId, 'running', { runId: 'r-bad', lastSeq: 0 });
        host.emitStatus(submit.sessionId, 'running');
        await waitFor(
          '第二句进队列',
          () => (host.sessions.get(submit.sessionId)?.inputQueue.length ?? 0) > 0,
        );
        host.runBudget.release(submit.budgetLease);
        host.emitStatus(submit.sessionId, 'idle', '装配没成');
        throw new Error('装配没成');
      }
      await race.driver(host, submit);
    };
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        const first = host.submit('s1', '第一句', 'read-only');
        // **等它真的跑起来再发第二句**：两条提交谁先走完前置的读盘不保证，
        // 拿相位当同步点，这一句才必然是"在别人跑着的时候发的"。
        await waitFor('第一轮跑起来', () => host.sessions.get('s1')?.phase === 'running');
        await host.submit('s1', '第二句', 'read-only');
        await expect(first).rejects.toThrow('装配没成');

        // 那一句要被接着跑，而不是留在队里等一个不会到来的收尾。
        await waitFor('压着的那句跑起来', () => race.started.length > 0);
        expect(host.sessions.get('s1')?.inputQueue).toHaveLength(0);
      },
      { driver: flaky, maxConcurrentRuns: 2 },
    );
  });

  /**
   * **派发途中新来的那一句不许插队。**
   *
   * 放行已经发生、运行还没落到 `running` 的那段窗口里，相位仍是 `queued`、预算也
   * 还没被占——而"还轮不轮得到它"此前只看这两样。于是用户此刻新发的一句会被判成
   * "可以直接跑"，抢在更早那句前面执行：两句乱序，而屏幕上没有一处说得出为什么。
   *
   * ## 为什么这一条直接喂判据，不走一整趟提交
   *
   * 端到端那种写法**测不出东西**：它要求"新那句恰好落在放行与落相位之间"，而这两者
   * 相隔几个微任务，谁先谁后没有任何东西保证。实测过——把这条判据整个删掉，
   * 端到端那一版照样绿（第一条派发抢先落了 `running`，于是新那句被另一道闸兜住）。
   * 一条杀不死变异的用例守不住任何东西，所以判据挪到它真正所在的那一层。
   */
  it('这条会话已经有一句在飞时，新来的一句照样入队', () => {
    const sessions = createSessionTable();
    sessions.create('s1', 'w1', 1);
    sessions.enqueue('s1', queuedInput('先'));

    // 泵认领走了那一句：**队列此刻是空的**，而这条会话有一句在飞。
    expect(sessions.claimQueued('s1').kind).toBe('input');
    expect(sessions.get('s1')?.inputQueue).toHaveLength(0);

    const host = {
      // **预算刻意留着空位**：要守的正是"光看预算与相位不够"。
      runBudget: { full: false },
      sessions,
      emitStatus: () => undefined,
      emitQueue: () => undefined,
      resumeQueued: async () => ({}),
    };
    const parked = enqueueIfBusy(host as never, 's1', 'queued', queuedInput('后'));

    expect(parked).toBe(true);
    expect(sessions.get('s1')?.inputQueue.map((one) => one.text)).toEqual(['后']);
  });

  it('旧轮收尾不能摘掉下一轮的派发位，落到运行相位后才释放', () => {
    const sessions = createSessionTable();
    sessions.create('s1', 'w1', 1);
    sessions.enqueue('s1', queuedInput('下一轮'));
    expect(sessions.beginDispatch('s1', '当前轮')).toBe(true);

    sessions.releaseDispatch('s1', '另一轮');
    expect(sessions.claimQueued('s1').kind).toBe('dispatching');

    sessions.setPhase('s1', 'running', { runId: '当前轮', lastSeq: 0 });
    expect(sessions.claimQueued('s1')).toMatchObject({ kind: 'input' });
  });
});
