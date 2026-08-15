/**
 * 组合根在起跑时登记运行索引。
 *
 * 为什么这件事必须由组合根做，而不是留给宿主：运行标识只活在帧头与 `run.started` 里，
 * 两者都是在途的；落盘的会话事件不含它。于是"按运行标识找回现场"这条能力，
 * 若不在这里落成，就会变成**每个宿主各记一份、且互不相通**的重复实现。
 *
 * 三条被钉死的性质：
 *  1. 起跑即登记，用户 / 工作区 / 会话三层落点一个不少；
 *  2. 索引挂在**进程层**（根是 AGENT_HOME）而非工作区层——查询入参只有运行标识，
 *     工作区级索引要求查询者先知道工作区，而那正是他要问的答案；
 *  3. 登记先于运行本身，因此**运行崩了之后现场照样导得出**——那恰恰是最需要它的场合。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type ProcessContext,
} from '@/composition/index';

import { textStep } from '../loop/support';
import { createFakeTransport, type ScriptedAttempt } from '../model/support';
import { fakeSandbox } from '../integration/support/agent-fixture';
import { dropHome, makeHome } from './support';

let home = '';
let runtime: ProcessContext | undefined;

afterEach(async () => {
  runtime?.dispose();
  runtime = undefined;
  if (home !== '') {
    await dropHome(home);
    home = '';
  }
});

interface Started {
  readonly runtime: ProcessContext;
  readonly startedAt: number;
}

/**
 * 走完整条装配链跑一次运行：进程 → 工作区 → 会话 → 运行 → agent。
 * 刻意不抄近路，本文件要证的正是"这条链上真的有人登记了"。
 */
async function runOnce(
  ids: {
    readonly userId: string;
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly runId: string;
  },
  attempts: readonly ScriptedAttempt[] = [textStep('好了。')],
): Promise<Started> {
  if (runtime === undefined) {
    home = await makeHome('composition-run-index');
    runtime = createProcessContext({
      home,
      sandbox: fakeSandbox(),
      transport: createFakeTransport({ attempts }),
    });
  }
  const workspace = await openWorkspaceContext(runtime, {
    userId: ids.userId,
    workspaceId: ids.workspaceId,
  });
  const session = openSessionContext(workspace, { sessionId: ids.sessionId });
  const run = beginRun(session, { runId: ids.runId });
  const agent = createAgent(run, {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    transport: createFakeTransport({ attempts }),
    retry: { baseDelayMs: 0, sleep: async () => {} },
  });

  await agent.start().catch(() => undefined);
  return { runtime, startedAt: run.startedAt };
}

describe('组合根 · 运行索引', () => {
  it('起跑即登记：只凭运行标识就能查回用户、工作区与会话', async () => {
    const started = await runOnce({
      userId: 'u1',
      workspaceId: 'w1',
      sessionId: 's1',
      runId: 'r-1',
    });

    expect(await started.runtime.runIndex.lookup('r-1')).toEqual({
      runId: 'r-1',
      userId: 'u1',
      workspaceId: 'w1',
      sessionId: 's1',
      startedAt: started.startedAt,
    });
  });

  it('索引在进程层：同一进程里两个工作区的运行，都只凭运行标识查得回', async () => {
    // 这条用例正是"为什么不是工作区级"的判据：查询者手上只有 runId。
    // 索引若随工作区各存一份，他得先猜对工作区才找得到——而那就是他要问的答案。
    await runOnce({ userId: 'u1', workspaceId: 'w1', sessionId: 's1', runId: 'r-a' });
    const started = await runOnce({
      userId: 'u2',
      workspaceId: 'w2',
      sessionId: 's2',
      runId: 'r-b',
    });

    const both = await Promise.all([
      started.runtime.runIndex.lookup('r-a'),
      started.runtime.runIndex.lookup('r-b'),
    ]);

    expect(both.map((one) => [one?.workspaceId, one?.userId])).toEqual([
      ['w1', 'u1'],
      ['w2', 'u2'],
    ]);
  });

  it('登记先于运行：端点当场就炸的那次运行，现场照样导得出', async () => {
    const started = await runOnce(
      { userId: 'u1', workspaceId: 'w1', sessionId: 's1', runId: 'r-boom' },
      [{ throws: new Error('端点炸了') }],
    );

    expect(await started.runtime.runIndex.lookup('r-boom')).toMatchObject({
      runId: 'r-boom',
      sessionId: 's1',
    });
  });

  it('没跑过的运行标识查回"不存在"，宿主据此给出可读的失败而不是崩溃', async () => {
    const started = await runOnce({
      userId: 'u1',
      workspaceId: 'w1',
      sessionId: 's1',
      runId: 'r-1',
    });

    expect(await started.runtime.runIndex.lookup('r-从来没有过')).toBeNull();
  });
});
