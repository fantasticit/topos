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

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@core/composition/index';
import { attachMemoryInjection, createMemoryStoreFor } from '@/runtime';
import { AGENT_PRE_STEP } from '@core/loop/events';

import { dropHome, makeHome } from './support/composition';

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

/*
 * **工作项视图那条审计搬走了。**
 *
 * 它此前在这里扫 core 的 `composition/interceptors.ts` 源码（那时 `attachWorkInjection`
 * 是那个文件的私有函数，导出它会让 `test/loop/scope.test.ts` 的工作项指纹多一个要
 * 报备的名字）。工作项外置之后那条注入器住在 `@topos/plugin-work`，而那个包**能直接
 * 拿到它**（`workInjectionInterceptor` 是转出的），于是判据从源码审计升级成了行为用例
 * ——`packages/topos-plugin-work/test/injection-isolation.test.ts`：并发的另一次运行
 * 触发请求前拦截点时，本运行的计划一个字都不会被刷进它的日志。
 *
 * 两条注入器仍共用同一条纪律，只是各自贴着自己的实现测——那比让一个包去扫另一个包的
 * 源码牢靠，也不会在对方重构时误红。
 */
