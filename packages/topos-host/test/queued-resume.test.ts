/**
 * **排队之后会不会轮到它。**
 *
 * 并发预算是宿主一份（`single-executor.test.ts` 自证过），一条会话撞上预算满时被压进
 * 队列、相位记 `queued`。那份用例停在这一步，而用户报障的正是**下一步**：
 *
 *  - 前面那条跑完了，排队的这条**永远没人来跑它**。此前唯一的出队点在 run driver 的
 *    收尾里，且它只 `dequeue(自己那条会话)`——别人腾出来的格子，排队的这条看不见。
 *    `RunBudget.wait()` / `waiters` 从写下来那天起零消费者，也就是说这条唤醒的路
 *    压根没接线。现象是「任务列表里一条任务一直显示排队中」。
 *  - 用户按停止**掐不掉一条排队中的会话**：`SessionTable.interrupt` 只调 `abort`，
 *    而那个回调是 run driver 真跑起来时才绑的——排队的这条根本没有。于是它既跑不起来
 *    也停不掉，队列里那句话还留着，重启客户端才消失。
 *  - 一次**没能起来的交付**（模型档案没了、工作区没了、装配抛了）会把预算的一格
 *    永久吃掉：`acquire()` 在收尾之前，而收尾挂在运行真的开始之后。攒够上限之后
 *    每一条提交都排队，且再没有运行会结束来释放——死锁，只能重启。
 *
 * 三条都用 `maxConcurrentRuns: 1` 逼出来：真实上限是 4，用 1 只是让"满"这件事在
 * 一条会话上就成立，判据一个字没变。
 */
import { describe, expect, it } from 'vitest';

import type { RunDriver } from '@/host.js';
import { EMPTY_MODEL_DOC } from '@topos/core';
import { mutateModelDoc } from '@/model-doc.js';
/*
 * **产线那个 driver 从它自己的模块引**。`@/host.js` 只是 import 了它、没有转出去，
 * 从那里取到的是 `undefined`——用例会抛一句 `not a function` 然后照样绿，因为
 * 断言等的正是"这一次没起来"。这条假绿是变异检验揪出来的：把还格子那一行整个删掉，
 * 四条用例一条都不红。
 */
import { defaultDriver } from '@/run-driver.js';

import { holdDriver, openWorkspace, provisionModel, withHost } from './support.js';

/** 等一个条件成立。**不许"睡 N 毫秒然后直接断言"**（`control/rules/coding-standards.md`）。 */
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

describe('预算腾出来之后', () => {
  it('排队的那一条自己开跑，不必等它自己的上一轮', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一条跑起来', () => held.started.length === 1);
        const queued = await host.submit('s2', '第二句', 'read-only');
        expect(queued.phase).toBe('queued');

        // 第一条让出那一格。**别人腾出来的格子，排队的这条要看得见。**
        held.finish('s1');

        await waitFor('排队的那条被放行', () => held.started.length === 2);
        expect(held.started).toEqual(['s1', 's2']);
        held.finish('s2');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });

  it('排队时选的模型档案与权限档位跟着这一句走，不退回上一轮的', async () => {
    const seen: { sandboxMode?: string; modelProfileId?: string }[] = [];
    const held = holdDriver();
    const spy: RunDriver = async (host, submit) => {
      seen.push({
        sandboxMode: submit.sandboxMode,
        ...(submit.modelProfileId === undefined ? {} : { modelProfileId: submit.modelProfileId }),
      });
      await held.driver(host, submit);
    };
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一条跑起来', () => held.started.length === 1);
        await host.submit('s2', '第二句', 'workspace-write');
        held.finish('s1');

        await waitFor('排队的那条被放行', () => held.started.length === 2);
        expect(seen[1]?.sandboxMode).toBe('workspace-write');
        held.finish('s2');
      },
      { driver: spy, maxConcurrentRuns: 1 },
    );
  });
});

describe('排队中的那一条也停得掉', () => {
  it('按停止之后相位回到空闲，且预算腾出来时不会再把它跑起来', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        await waitFor('第一条跑起来', () => held.started.length === 1);
        await host.submit('s2', '第二句', 'read-only');

        host.interruptSession('s2');

        expect(host.sessions.get('s2')?.phase).toBe('idle');
        held.finish('s1');
        // 掐掉的那句不许在预算腾出来之后又冒出来跑一遍。
        await waitFor('第一条收场', () => host.sessions.get('s1')?.phase === 'idle');
        expect(held.started).toEqual(['s1']);
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });
});

/**
 * **跑的是产线那个 driver，不是替身。**
 *
 * 这条规矩的主人是 `defaultDriver`：`acquire()` 在装配之前、还格子的那一处
 * （`agent.start()` 的收尾）在装配之后，中间隔着好几个 `await`。拿一个自己
 * `acquire()` 完就抛的假 driver 去测，测的是那份替身的行为——产线上把那圈 `try`
 * 整个删掉，它照样绿。
 *
 * 触发点：**装配途中模型档案没了**。`submit` 开头先解析过一次档案（那时还在），
 * 随后 `defaultDriver` 在装配里再解析一次——中间这段窗口里档案被删掉，于是它在
 * `acquire()` 之后抛。这是真实形态（用户在任务跑起来的那一刻删掉了那个档案），
 * 且不需要活的模型端点。
 */
describe('没能起来的那一次不占着并发格', () => {
  it('装配途中抛错之后，那一格还回来了', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        await expect(host.submit('s1', '第一句', 'read-only')).rejects.toThrow();

        // 上限为 1 的宿主：这一格要是收不回来，此后每一条提交都排队，而再没有
        // 运行会结束来释放——一次只能靠重启解开的死锁。
        expect(host.runBudget.active).toBe(0);
        expect(host.runBudget.full).toBe(false);
        // 相位也要落回去，否则界面上那条任务永远转着一个不会到来的圈。
        expect(host.sessions.get('s1')?.phase).toBe('idle');
      },
      {
        /*
         * 包一层**只为制造那个窗口**：进产线 driver 之前把档案清空，此后
         * `defaultDriver` 原样跑它自己那条装配路径。**这一层一个字节的预算都不碰。**
         */
        driver: async (host, submit) => {
          await mutateModelDoc(host.process.docs, () => ({
            doc: EMPTY_MODEL_DOC,
            result: undefined,
          }));
          await defaultDriver(host, submit);
        },
        maxConcurrentRuns: 1,
      },
    );
  });
});
