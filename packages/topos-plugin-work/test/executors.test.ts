/**
 * 按 `assignee.kind` 分派执行体：**没有执行体的项不许安静地停在进行中**。
 *
 * 这里钉的是本仓一条真实欠账的反面：`job` 的执行机器（`work/job.ts`）写完了、测了、
 * 导出了，全仓零生产调用者；`member` 连一条生产路径都没有。后果是一条指派给成员或
 * 后台作业的项被推进到 `in_progress` 之后永远停在那儿，没有任何一处报错。
 *
 * 两条取证纪律：
 *
 *  1. **`self` / `user` 与"注册漏了"必须验到差别**：前者没有执行体是正常形态，后者是事故。
 *     只断言"两种都没起东西"是杀不死变异的——把两条合并成一支，用例照绿，而合并正是
 *     今天那个 bug 的形状。因此这里同时钉住**结局的值**与**停摆出口收没收到东西**。
 *  2. **"接得上 `JobManager`"用真的 `JobManager` + 真子进程取证**，不是"某个替身被调用过"。
 *     替身能证明的只是我们记得调了某个方法；而这条接缝要证明的是那个签名真的对得上、
 *     那条命令真的跑起来了。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createNodeProcessRunner } from '@core/node/process-runner';
import { createLocalBlobStore } from '@core/store';
import {
  createWorkExecutorRegistry,
  decideWorkDispatch,
  type StalledWorkDispatch,
} from '@/executors';
import { createJobManager, type JobManager, type JobOutcome } from '@/job';
import type { WorkAssignee, WorkItem } from '@/types';

function itemWith(assignee: WorkAssignee, id = 'w1'): WorkItem {
  return {
    id,
    title: '干一件活',
    status: 'in_progress',
    scope: 'session',
    assignee,
    origin: { kind: 'model' },
  };
}

/** 这条用例里不该有任何停摆；真出现了就让它当场炸，而不是悄悄记一笔。 */
function neverStalls(stalled: StalledWorkDispatch): never {
  throw new Error(`不该有停摆，却收到了 ${JSON.stringify(stalled)}`);
}

const roots: string[] = [];
let manager: JobManager | undefined;

afterEach(() => {
  manager?.cancelAll();
  manager = undefined;
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 等到作业收场回调到手为止。轮询而不是定时：睡固定毫秒的用例在慢机器上会假红。 */
async function waitForOutcome(outcomes: readonly JobOutcome[], timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (outcomes.length === 0) {
    if (Date.now() > deadline) {
      throw new Error('等作业收场超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function makeJobManager(): { jobs: JobManager; outcomes: JobOutcome[] } {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-executors-')));
  roots.push(root);
  const outcomes: JobOutcome[] = [];
  const jobs = createJobManager({
    shell: ['/bin/sh', '-c'],
    runner: createNodeProcessRunner(),
    blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
    cwd: root,
    env: { PATH: process.env.PATH ?? '' },
    lifecycleId: 'life-1',
    timeoutMs: 20_000,
    onFinished: (outcome) => {
      outcomes.push(outcome);
    },
  });
  manager = jobs;
  return { jobs, outcomes };
}

describe('工作项执行体注册表', () => {
  it('指派给成员却没有登记成员执行体时，如实报出去，而不是让它安静停在进行中', async () => {
    const stalled: StalledWorkDispatch[] = [];
    const registry = createWorkExecutorRegistry({
      onStalled: (entry) => {
        stalled.push(entry);
      },
    });

    const outcome = await registry.dispatch(
      itemWith({ kind: 'extension', extKind: 'member', params: { member: '张三' } }),
    );

    expect(outcome).toEqual({ kind: 'unregistered', workId: 'w1', assignee: 'member' });
    expect(stalled).toEqual([{ kind: 'unregistered', workId: 'w1', assignee: 'member' }]);
  });

  it('登记过执行体的种类，派发时把整条工作项交给它，并如实记成已起', async () => {
    const seen: WorkItem[] = [];
    const registry = createWorkExecutorRegistry({ onStalled: neverStalls });
    registry.register('member', {
      start: (item) => {
        seen.push(item);
      },
    });

    const item = itemWith({ kind: 'extension', extKind: 'member', params: { member: '张三' } });
    const outcome = await registry.dispatch(item);

    expect(outcome).toEqual({ kind: 'started', workId: 'w1', assignee: 'member' });
    expect(seen).toEqual([item]);
  });

  it('self 与 user 没有执行体是正常形态：结局与"注册漏了"不是同一个值，也不进停摆出口', async () => {
    const stalled: StalledWorkDispatch[] = [];
    const registry = createWorkExecutorRegistry({
      onStalled: (entry) => {
        stalled.push(entry);
      },
    });

    const own = await registry.dispatch(itemWith({ kind: 'self' }, 'w-self'));
    const human = await registry.dispatch(itemWith({ kind: 'user' }, 'w-user'));
    const missing = await registry.dispatch(itemWith({ kind: 'job', command: 'true' }, 'w-job'));

    expect(own).toEqual({ kind: 'no-executor', workId: 'w-self', assignee: 'self' });
    expect(human).toEqual({ kind: 'no-executor', workId: 'w-user', assignee: 'user' });
    // 同一次派发里，"漏了"这条走的是另一支，且只有它进了停摆出口。
    expect(missing).toEqual({ kind: 'unregistered', workId: 'w-job', assignee: 'job' });
    expect(stalled.map((entry) => entry.workId)).toEqual(['w-job']);
  });

  it('执行体起不来时记成起失败并报出去，且不把调用方的循环打死', async () => {
    const stalled: StalledWorkDispatch[] = [];
    const registry = createWorkExecutorRegistry({
      onStalled: (entry) => {
        stalled.push(entry);
      },
      executors: {
        job: {
          start: () => {
            throw new Error('这条项已经有一个作业在跑');
          },
        },
        member: { start: () => Promise.resolve() },
      },
    });

    const failed = await registry.dispatch(itemWith({ kind: 'job', command: 'true' }, 'w-job'));
    // 上一条炸了之后，下一条照常起——一次起不来不连坐。
    const next = await registry.dispatch(
      itemWith({ kind: 'extension', extKind: 'member', params: { member: '张三' } }, 'w-mem'),
    );

    expect(failed).toEqual({
      kind: 'start-failed',
      workId: 'w-job',
      assignee: 'job',
      message: '这条项已经有一个作业在跑',
    });
    expect(next).toEqual({ kind: 'started', workId: 'w-mem', assignee: 'member' });
    expect(stalled).toEqual([failed]);
  });

  it('同一种执行者重复登记会被拒——两个执行体抢同一条项就是竞态', () => {
    const registry = createWorkExecutorRegistry({
      onStalled: neverStalls,
      executors: { member: { start: () => undefined } },
    });

    expect(() => registry.register('member', { start: () => undefined })).toThrow(TypeError);
    expect(registry.registered()).toEqual(['member']);
  });

  it('判定只回答"该由谁跑"，一个执行体都不会被碰', () => {
    const calls: string[] = [];
    const registry = createWorkExecutorRegistry({
      onStalled: neverStalls,
      executors: {
        job: {
          start: (item) => {
            calls.push(item.id);
          },
        },
      },
    });

    const decision = registry.decide(itemWith({ kind: 'job', command: 'true' }, 'w-job'));
    const again = registry.decide(itemWith({ kind: 'job', command: 'true' }, 'w-job'));

    expect(decision).toEqual({ kind: 'dispatch', assignee: 'job' });
    expect(again).toEqual(decision);
    expect(calls).toEqual([]);
  });

  it('纯判定同参两次结论逐字相同，且未登记的种类判成"漏了"而非"没有执行体"', () => {
    const member: WorkAssignee = {
      kind: 'extension',
      extKind: 'member',
      params: { member: '张三' },
    };

    expect(decideWorkDispatch(member, ['job'])).toEqual({
      kind: 'unregistered',
      assignee: 'member',
    });
    expect(decideWorkDispatch(member, ['job', 'member'])).toEqual({
      kind: 'dispatch',
      assignee: 'member',
    });
    expect(decideWorkDispatch({ kind: 'user' }, [])).toEqual({
      kind: 'no-executor',
      assignee: 'user',
    });
  });

  it('接得上真的 JobManager：派发一条作业项之后，那条命令真的在跑并跑到收场', async () => {
    const { jobs, outcomes } = makeJobManager();
    const registry = createWorkExecutorRegistry({
      onStalled: neverStalls,
      executors: {
        job: {
          start: (item) => {
            jobs.start(item);
          },
        },
      },
    });

    const item = itemWith({ kind: 'job', command: `${process.execPath} -e ""` }, 'w-real');
    const outcome = await registry.dispatch(item);
    const running = jobs.list().map((entry) => entry.workId);
    await waitForOutcome(outcomes);

    expect(outcome).toEqual({ kind: 'started', workId: 'w-real', assignee: 'job' });
    // 派发返回的那一刻它已经在跑了——"起没起来"不等于"跑没跑完"。
    expect(running).toEqual(['w-real']);
    expect(outcomes[0]?.status).toBe('done');
  });
});
