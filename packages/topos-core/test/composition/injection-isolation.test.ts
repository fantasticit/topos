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
 */
import { afterEach, describe, expect, it } from 'vitest';

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import { attachMemoryInjection, createMemoryStoreFor } from '@/composition/memory';
import { AGENT_PRE_STEP } from '@/loop/events';

import { dropHome, makeHome } from './support';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

async function fixture() {
  const home = await makeHome('inject-isolation');
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const sessionA = openSessionContext(workspace, { sessionId: 'sa' });
  return { runtime, sessionA };
}

/** 直接把请求前拦截点跑一遍。不起模型、不跑主循环——本条性质与两者都无关。 */
async function fireStep(
  runtime: ReturnType<typeof createProcessContext>,
  payload: { readonly runId: string; readonly sessionId: string },
): Promise<void> {
  await runtime.registry.events.run(
    AGENT_PRE_STEP,
    {
      runId: payload.runId,
      sessionId: payload.sessionId,
      turnIndex: 0,
      stepIndex: 0,
      claim: { inputs: [{ type: 'user.message', text: '公司的报销流程是什么' }] },
      owesTools: false,
    },
    async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
  );
}

describe('每步注入只管自己那次运行', () => {
  it('别的运行走一步，不会把记忆写进本运行的会话日志', async () => {
    const { runtime, sessionA } = await fixture();
    const runA = beginRun(sessionA, { runId: 'ra' });
    const store = createMemoryStoreFor(runA);
    await store.write({
      scope: 'workspace',
      text: '公司的报销流程：先在系统里提单，再交给直属主管。',
      source: 'model',
    });
    const dispose = attachMemoryInjection({ run: runA, store });

    // 另一次运行的一步。它的 runId 不是 ra——本拦截器一个字都不该写。
    await fireStep(runtime, { runId: 'rb', sessionId: 'sb' });
    expect(await sessionA.log.records()).toEqual([]);

    // 对照组：**同一个 runId** 走一步就必须写。没有它，上面那条断言在
    // "注入整个坏掉了"时也成立。
    await fireStep(runtime, { runId: 'ra', sessionId: 'sa' });
    const records = await sessionA.log.records();
    expect(records.map((record) => record.value.type)).toEqual(['memory.injected']);

    dispose();
    runA.dispose();
  });

  it('闸门认的是运行而不是会话：同一会话里别人的运行同样进不来', async () => {
    const { runtime, sessionA } = await fixture();
    const runA = beginRun(sessionA, { runId: 'ra' });
    const store = createMemoryStoreFor(runA);
    await store.write({ scope: 'workspace', text: '报销流程的说明', source: 'model' });
    const dispose = attachMemoryInjection({ run: runA, store });

    // 同一个会话、不同的运行：那次运行有它自己的一份拦截器，不该由这一份代劳。
    await fireStep(runtime, { runId: 'rb', sessionId: 'sa' });

    expect(await sessionA.log.records()).toEqual([]);
    dispose();
    runA.dispose();
  });

  it('撤掉之后总线上不留任何东西——跑几小时的宿主不该攒下指向已结束运行的注入器', async () => {
    const { runtime, sessionA } = await fixture();
    const runA = beginRun(sessionA, { runId: 'ra' });
    const store = createMemoryStoreFor(runA);
    await store.write({ scope: 'workspace', text: '报销流程的说明', source: 'model' });

    attachMemoryInjection({ run: runA, store })();

    await fireStep(runtime, { runId: 'ra', sessionId: 'sa' });
    expect(await sessionA.log.records()).toEqual([]);
    runA.dispose();
  });
});

/**
 * 工作项视图的注入器与上面同一个形状、同一个风险，但它**没有导出**
 * （`attachWorkInjection` 是 `composition/agent.ts` 的私有函数，导出它会让
 * `test/loop/scope.test.ts` 的工作项指纹多一个要报备的名字，而那不值得）。
 *
 * 因此这一条退而求其次做**源码审计**：审计比行为用例弱——它守得住"那道闸还在"，
 * 守不住"那道闸判对了"。之所以够用，是因为闸门本身只有一行、且与上面那三条
 * 已经用行为钉死的完全同构；真正会退化的是有人重构时**整段删掉**它。
 */
describe('工作项视图的注入器也有同一道闸', () => {
  it('attachWorkInjection 里比对了 payload.runId', async () => {
    const source = await readFile(
      path.join(process.cwd(), 'src', 'composition', 'agent.ts'),
      'utf8',
    );
    const body = source.slice(source.indexOf('function attachWorkInjection'));
    const fn = body.slice(0, body.indexOf('\n}\n'));

    expect(fn).toContain('payload.runId !== run.runId');
  });
});
