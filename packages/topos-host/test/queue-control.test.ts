/**
 * **队列交到用户手里之后**：改序、撤一项、改文本、让某一项立刻执行。
 *
 * 四条都落在宿主上，因为队列的真相源在宿主（界面本地再攒一份会与跨会话预算那条
 * 对不上）。这一份守的是它们各自的边界，以及**它们撞上正在发生的出队时会怎样**。
 *
 * ## 为什么改序传的是全量 id 而不是「从 i 挪到 j」
 *
 * 出队随时可能发生：泵会 `claimQueued` 取走队首，放行失败还会 `requeueFront` 塞回去。
 * 用户看着屏幕上的第 2 项按下"上移"，请求送到宿主时那一项可能已经是第 1 项了——
 * 任何基于下标的表达都会指错人，而指错人的现象是「我明明拖的是 A，动的却是 B」。
 *
 * ## 「立即执行」为什么不能复用 `interruptSession`
 *
 * 那一条会先 `cancelQueuedInput` 把**整条队列清空**——那是「用户按停止 = 这件事别干了」
 * 的正确语义，用在插队上会顺手删掉其余排队项。所以掐运行与清队列必须是两半。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { HostError } from '@/errors.js';
import type { RunDriver, ToposHost } from '@/host.js';
import {
  beginQueuedEdit,
  promoteQueued,
  removeQueued,
  reorderQueue,
  updateQueued,
} from '@/run-queue.js';

import {
  drainingDriver,
  openWorkspace,
  provisionModel,
  queuedTextsOf,
  queueSink,
  withHost,
  type QueueSnapshotEnvelope,
} from './support.js';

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
 * 队里那些话，按顺序。**取自客户端收到的最后一条快照**，不取宿主内存表。
 *
 * 断在内存表上是这一份最初的写法，而它咬不住任何一处漏播：改序 / 撤项 / 改文本全都是
 * 先动表再 `emitQueue`，删掉后者内存表照样对——实测同时删掉五处 `emitQueue`，全量
 * 1215 条一条不红。而界面那一份是照快照整体替换的，漏一次它就停在旧样子且不报错。
 */
function textsOf(sink: readonly QueueSnapshotEnvelope[]): readonly string[] {
  return queuedTextsOf(sink);
}

/** 队里第 n 项的身份。 */
function idAt(host: ToposHost, sessionId: string, index: number): string {
  const id = host.sessions.queueOf(sessionId)[index]?.id;
  if (id === undefined) {
    throw new Error(`队列里没有第 ${String(index)} 项`);
  }
  return id;
}

/** 一条跑着一句、队里压着三句的会话。 */
async function withQueued(
  run: (
    host: ToposHost,
    held: ReturnType<typeof drainingDriver>,
    sink: QueueSnapshotEnvelope[],
  ) => Promise<void>,
): Promise<void> {
  const held = drainingDriver();
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      // 断言取自这里收到的快照，不取内存表（理由见 `textsOf`）。
      const sink = queueSink(host, 's1');
      void host.submit('s1', '正在跑', 'read-only');
      await waitFor('第一句跑起来', () => held.started.length === 1);
      await host.submit('s1', '甲', 'read-only');
      await host.submit('s1', '乙', 'read-only');
      await host.submit('s1', '丙', 'read-only');
      await run(host, held, sink);
    },
    { driver: held.driver },
  );
}

describe('恢复失败的图片队列项', () => {
  it.each(['edit', 'promote'])('保留原附件并重新派发（%s）', async (action) => {
    const held = drainingDriver();
    const imageAttachmentPaths = ['uploads/shot.png'];
    let enabled = false;
    const driver: RunDriver = async (host, submit) => {
      if (!enabled) {
        throw new HostError('IMAGE_INPUT_UNAVAILABLE', '当前会话无法读取图片。');
      }
      expect(submit.imageAttachmentPaths).toEqual(imageAttachmentPaths);
      await held.driver(host, submit);
    };
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        const rpc = (method: string, params: Record<string, unknown>) =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method,
            params: { sessionId: 's1', ...params },
          });
        const hold = host.runBudget.reserve();
        expect(hold).toBeDefined();
        if (hold === undefined) {
          throw new Error('未占用队列测试所需的预算');
        }
        expect(
          await rpc('session.submit', { text: '查看图片', imageAttachmentPaths }),
        ).toHaveProperty('result');
        const id = idAt(host, 's1', 0);
        host.runBudget.cancelReservation(hold);
        await waitFor('图片队列项失败后保留原项', () => host.sessions.get('s1')?.phase === 'error');
        expect(idAt(host, 's1', 0)).toBe(id);
        enabled = true;
        if (action === 'edit') {
          expect(await rpc('session.queue.edit.start', { id })).toMatchObject({
            result: { ok: true },
          });
          expect(
            await rpc('session.queue.update', { id, text: '重新查看图片', imageAttachmentPaths }),
          ).toMatchObject({ result: { ok: true } });
        } else {
          expect(await rpc('session.queue.promote', { id })).toMatchObject({
            result: { ok: true },
          });
        }
        await waitFor('原图重新派发', () => held.started.length === 1);
        expect(held.started).toEqual([action === 'edit' ? '重新查看图片' : '查看图片']);
        expect(host.sessions.queueOf('s1')).toEqual([]);
        held.finish('s1');
      },
      { driver, maxConcurrentRuns: 1 },
    );
  });
});

describe('改序', () => {
  it('按给定的身份顺序重排', async () => {
    await withQueued(async (host, held, sink) => {
      const [jia, yi, bing] = [idAt(host, 's1', 0), idAt(host, 's1', 1), idAt(host, 's1', 2)];
      reorderQueue(host, 's1', [bing, jia, yi]);
      expect(textsOf(sink)).toEqual(['丙', '甲', '乙']);
      held.finish('s1');
    });
  });

  it('认不出的身份忽略掉，一项真实的都不许丢', async () => {
    await withQueued(async (host, held, sink) => {
      const bing = idAt(host, 's1', 2);
      // 只提到一项，外加一个不存在的：其余按原相对次序缀在后面。
      reorderQueue(host, 's1', [bing, '这个 id 不存在']);
      expect(textsOf(sink)).toEqual(['丙', '甲', '乙']);
      held.finish('s1');
    });
  });
});

describe('撤掉一项', () => {
  it('只撤那一项', async () => {
    await withQueued(async (host, held, sink) => {
      removeQueued(host, 's1', idAt(host, 's1', 1));
      expect(textsOf(sink)).toEqual(['甲', '丙']);
      held.finish('s1');
    });
  });

  it('撤到一项不剩时相位落回 idle——否则屏幕上那条任务永远转着一个不会到来的圈', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');
        const sink = queueSink(host, 's2');

        // 用满预算把 s2 整条会话压成 `queued`（它自己一轮都没跑）。
        void host.submit('s1', '占着格子', 'read-only');
        await waitFor('s1 跑起来', () => held.started.length === 1);
        await host.submit('s2', 's2 的第一句', 'read-only');
        await waitFor('s2 排上队', () => host.sessions.get('s2')?.phase === 'queued');

        removeQueued(host, 's2', idAt(host, 's2', 0));
        expect(textsOf(sink)).toEqual([]);
        expect(host.sessions.get('s2')?.phase).toBe('idle');

        held.finish('s1');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });

  /**
   * **排队中被按停止 ≠ 任务已完成。**
   *
   * 这一跳是 `queued → idle`，而桌面壳的通知分类器把 `queued` 算作"活动中"，落回
   * `idle` 且没有失败原因就判为「任务已完成」。于是一条**一句话都还没跑过**的会话被
   * 用户亲手撤下来，屏幕上弹出「任务已完成」——与把中止报成「任务失败」是同一类假话。
   *
   * 判据落在**广播出去的那个信封带没带中止标记**上，不落在相位是不是 `idle`
   * ——后者在写错的实现里同样成立。
   */
  it('排队中被按停止时相位信封带上中止标记', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        const statuses: { readonly phase: string | undefined; readonly stopped: unknown }[] = [];
        host.onEnvelope((envelope) => {
          const one = envelope as {
            type?: string;
            sessionId?: string;
            phase?: string;
            stopped?: unknown;
          };
          if (one.type === 'status' && one.sessionId === 's2') {
            statuses.push({ phase: one.phase, stopped: one.stopped });
          }
        });

        // 用满预算把 s2 整条会话压成 `queued`（它自己一轮都没跑）。
        void host.submit('s1', '占着格子', 'read-only');
        await waitFor('s1 跑起来', () => held.started.length === 1);
        await host.submit('s2', 's2 的第一句', 'read-only');
        await waitFor('s2 排上队', () => host.sessions.get('s2')?.phase === 'queued');

        host.interruptSession('s2');

        const terminal = [...statuses].reverse().find((one) => one.phase === 'idle');
        expect(terminal?.stopped).toBe(true);

        held.finish('s1');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });
});

describe('改文本', () => {
  it('一项正在编辑时拒绝锁住另一项，避免第一项按旧内容执行', async () => {
    await withQueued(async (host, held) => {
      const first = idAt(host, 's1', 0);
      const second = idAt(host, 's1', 1);

      expect(beginQueuedEdit(host, 's1', first)).toEqual({ ok: true });
      expect(beginQueuedEdit(host, 's1', first)).toEqual({ ok: true });
      expect(beginQueuedEdit(host, 's1', second)).toEqual({
        ok: false,
        reason: 'another-item-editing',
      });

      held.finish('s1');
      await waitFor('未编辑的第二项先执行', () => held.started.includes('乙'));
      expect(held.started).toEqual(['正在跑', '乙']);
      held.finish('s1');
    });
  });

  it('编辑中的项轮到队首时自动后移，提交后仍在原队列中等待', async () => {
    await withQueued(async (host, held, sink) => {
      const editing = idAt(host, 's1', 0);
      expect(beginQueuedEdit(host, 's1', editing)).toEqual({ ok: true });

      held.finish('s1');
      await waitFor('未编辑的下一项先执行', () => held.started.includes('乙'));
      expect(textsOf(sink)).toEqual(['丙', '甲']);

      updateQueued(host, 's1', editing, '甲改过了');
      expect(textsOf(sink)).toEqual(['丙', '甲改过了']);
      held.finish('s1');
    });
  });

  it('改的是那一项，位置不动', async () => {
    await withQueued(async (host, held, sink) => {
      updateQueued(host, 's1', idAt(host, 's1', 1), '乙改过了');
      expect(textsOf(sink)).toEqual(['甲', '乙改过了', '丙']);
      held.finish('s1');
    });
  });

  it('带着预先批准的那一项一律拒绝——那是一次无人值守运行的授权', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        const sink = queueSink(host, 's1');
        void host.submit('s1', '正在跑', 'read-only');
        await waitFor('第一句跑起来', () => held.started.length === 1);
        // 无人值守入口带着 `preapproval`；预算满时它原样落进同一个队列。
        await host.submit('s1', '后台作业那一句', 'read-only', undefined, {
          scope: 'workspace',
          tools: [],
        } as never);

        const outcome = updateQueued(host, 's1', idAt(host, 's1', 0), '换成别的话');
        expect(outcome.ok).toBe(false);
        // 拒绝不是静默：文本一个字都没变。
        expect(textsOf(sink)).toEqual(['后台作业那一句']);

        held.finish('s1');
      },
      { driver: held.driver },
    );
  });
});

describe('立即执行', () => {
  it('掐掉当前这一轮，被点的那一项接着跑，其余排队项一项不少', async () => {
    await withQueued(async (host, held, sink) => {
      const bing = idAt(host, 's1', 2);
      promoteQueued(host, 's1', bing);

      // 当前那一轮被掐掉，收尾把队首放行——队首现在是「丙」。
      await waitFor('丙接着跑', () => held.started.includes('丙'));
      expect(held.started).toEqual(['正在跑', '丙']);
      // **其余两项一项都不许少**：这正是不能复用 `interruptSession` 的理由。
      expect(textsOf(sink)).toEqual(['甲', '乙']);

      held.finish('s1');
    });
  });

  it('当前这一轮还没起来时如实说，不假装掐掉了什么', async () => {
    const held = drainingDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');
        const sink = queueSink(host, 's2');

        void host.submit('s1', '占着格子', 'read-only');
        await waitFor('s1 跑起来', () => held.started.length === 1);
        // s2 整条会话在排队：它没有可掐的运行。
        await host.submit('s2', 's2 甲', 'read-only');
        await host.submit('s2', 's2 乙', 'read-only');
        await waitFor('s2 排上队', () => host.sessions.get('s2')?.phase === 'queued');

        const outcome = promoteQueued(host, 's2', idAt(host, 's2', 1));
        expect(outcome).toEqual({ ok: true, aborted: false });
        expect(textsOf(sink)).toEqual(['s2 乙', 's2 甲']);

        held.finish('s1');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });
});

describe('根本没有这个身份', () => {
  /**
   * **与「刚被放行」必须分得开。** 两者在队列里都表现为"找不到"，但对用户是完全不同的
   * 两句话：一个是"晚了一步"，一个是"你点的东西不存在"。判据塌成一种的话，界面就只能
   * 说一句含糊的失败。
   */
  it('回执说的是找不到，不是已经交出去了', async () => {
    await withQueued(async (host, held) => {
      expect(removeQueued(host, 's1', '压根没有这个 id')).toEqual({
        ok: false,
        reason: 'not-found',
      });
      expect(promoteQueued(host, 's1', '压根没有这个 id')).toEqual({
        ok: false,
        reason: 'not-found',
      });

      held.finish('s1');
    });
  });
});

describe('撞上已经交出去的那一项', () => {
  it('三条变更都回执说实话，不静默当作成功', async () => {
    // 这一条断的是**回执**，不是快照：那三次调用一个字都不该动队列。
    await withQueued(async (host, held) => {
      const jia = idAt(host, 's1', 0);
      // 泵把队首认领走（模拟"已经在飞"），此刻它已经不在队列里了。
      expect(host.sessions.claimQueued('s1').kind).toBe('input');

      expect(removeQueued(host, 's1', jia)).toEqual({ ok: false, reason: 'already-dispatched' });
      expect(updateQueued(host, 's1', jia, '改不动了')).toEqual({
        ok: false,
        reason: 'already-dispatched',
      });
      expect(promoteQueued(host, 's1', jia)).toEqual({
        ok: false,
        reason: 'already-dispatched',
      });

      held.finish('s1');
    });
  });
});
