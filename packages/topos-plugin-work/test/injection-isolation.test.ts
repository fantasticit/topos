/**
 * 每步注入的拦截器**只管自己那次运行**。
 *
 * 这条性质没有任何现象，所以必须有用例守着。拦截器注册在**进程级**总线上——
 * 那是它能在不改主循环的前提下挂上去的原因，也是它的风险来源：总线不认识
 * "运行"，任何一次运行的每一步都会把总线上**所有**注册者叫一遍。于是同进程若有
 * 第二次运行并发跑着，B 的每一步都会触发 A 那份拦截器，而 A 那份闭包里握着的是
 * **A 的日志**——B 的动作把内容写进了 A 的会话。
 *
 * 坏在哪：A 的历史里凭空多出几条注入，它们的内容取自 B 的上下文；两边都不报错，
 * 两边的测试都是绿的，只有用户会看到 agent 忽然提起一件它没问过的事。
 *
 * 判据用 `runId` 而不是 `sessionId`：同一会话的第二次运行有它自己的一份拦截器，
 * 不该由这一份代劳（代劳的话，两份都写，注入会重复——虽然幂等兜得住，
 * 但"谁负责写"这件事就没有答案了）。
 *
 * ## 它此前是一条源码审计，现在是一条行为用例
 *
 * 外置之前 `attachWorkInjection` 是 core 的私有函数，`@topos/plugin-memory` 只能
 * 扫源码断言那一行 `payload.runId !== run.runId` 还在——审计守得住"闸还在"，
 * 守不住"闸判对了"。搬进本包之后 `workInjectionInterceptor` 是转出的，
 * 判据因此升级成**日志里到底写没写**。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_PRE_STEP,
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import type { AgentConfig } from '@topos/core';

import {
  WORK_CONFIG_KEY,
  workInjectionInterceptor,
  type WorkApplyResult,
  type WorkItem,
  type WorkStore,
} from '@/index';

import { workInjectedTextOf } from '@/events';

import { dropHome, makeHome } from '@topos/core/testing';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

const ITEM: WorkItem = {
  id: 'w1',
  title: '只此一项',
  status: 'in_progress',
  scope: 'session',
  assignee: { kind: 'self' },
  origin: { kind: 'model' },
};

/** 只读的存储替身：本用例要验的是"写没写日志"，不是落盘怎么折叠。 */
const STORE: WorkStore = {
  async load(): Promise<readonly WorkItem[]> {
    return [ITEM];
  },
  async apply(): Promise<WorkApplyResult> {
    throw new Error('本用例不写工作项');
  },
};

async function fixture(label: string, runId: string, sessionId: string) {
  const home = await makeHome(label);
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId });
  const run = beginRun(session, { runId });
  return { runtime, session, run };
}

/** 直接把请求前拦截点跑一遍，冒充**某一次运行**的一步。不起模型、不跑主循环。 */
async function fireStep(
  runtime: ReturnType<typeof createProcessContext>,
  who: { readonly runId: string; readonly sessionId: string },
): Promise<void> {
  await runtime.registry.events.run(
    AGENT_PRE_STEP,
    { ...who, turnIndex: 0, stepIndex: 0, claim: { inputs: [] }, owesTools: false },
    async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
  );
}

const CONFIG = {
  modelName: 'test-model',
  extensions: { [WORK_CONFIG_KEY]: { store: STORE } },
} as unknown as AgentConfig;

describe('工作项视图的注入器只管自己那次运行', () => {
  it('自己那一步：视图落进自己的会话日志', async () => {
    const { runtime, session, run } = await fixture('work-inject-own', 'r1', 's1');
    const detach = workInjectionInterceptor.attach({ run, config: CONFIG, cache: undefined });

    await fireStep(runtime, { runId: 'r1', sessionId: 's1' });

    const records = await session.log.records();
    expect(records.map((record) => workInjectedTextOf(record.value) !== undefined)).toEqual([true]);
    detach?.();
    run.dispose();
  });

  /**
   * **别人那一步：一个字都不许落进这条会话。**
   *
   * 判据落在**日志内容**上，不是"闸的那一行还在源码里"：把 `payload.runId !== run.runId`
   * 那行删掉，这条当场红——而源码审计只在有人整段删掉它时才红。
   */
  it('并发的另一次运行触发同一个拦截点时，本会话的日志一条都不多', async () => {
    const { runtime, session, run } = await fixture('work-inject-other', 'r1', 's1');
    const detach = workInjectionInterceptor.attach({ run, config: CONFIG, cache: undefined });

    await fireStep(runtime, { runId: 'r-other', sessionId: 's-other' });

    expect(await session.log.records()).toEqual([]);
    detach?.();
    run.dispose();
  });
});

describe('稀疏视图中的状态注入', () => {
  it('最新快照被移出后重注当前状态，不能由较旧的完整快照冒充', async () => {
    const target = await fixture('work-sparse', 'run-sparse', 'session-sparse');
    const dispose = workInjectionInterceptor.attach({
      run: target.run,
      config: CONFIG,
      cache: undefined,
    });
    try {
      await fireStep(target.runtime, { runId: 'run-sparse', sessionId: 'session-sparse' });
      const records = await target.session.log.records();
      const snapshot = records.find(({ value }) => workInjectedTextOf(value) !== undefined)!;
      const { sourceRefOf, segmentReceiptOf } = await import('@topos/core/extension');
      await target.session.log.append([
        { type: 'assistant.message', text: '上轮已结束' },
        { type: 'user.message', text: '继续' },
      ]);
      await target.session.log.append([
        {
          type: 'session.view-commit',
          version: 1,
          sourceSessionId: 'session-sparse',
          baseThroughSeq: await target.session.log.lastSeq(),
          edits: [
            {
              kind: 'segment',
              sources: [sourceRefOf(snapshot)],
              text: segmentReceiptOf([sourceRefOf(snapshot)], { locator: 'snapshot', bytes: 1 }),
              archive: { locator: 'snapshot', bytes: 1 },
            },
          ],
        },
      ]);
      await fireStep(target.runtime, { runId: 'run-sparse', sessionId: 'session-sparse' });
      const injected = (await target.session.log.records()).filter(
        ({ value }) => workInjectedTextOf(value) !== undefined,
      );
      expect(injected).toHaveLength(2);
      expect(workInjectedTextOf(injected[1]!.value)).toBe(workInjectedTextOf(injected[0]!.value));
    } finally {
      dispose?.();
      target.runtime.dispose();
    }
  });
});
