/**
 * tasks 9.9：级联取消**真的把进程掐掉**。
 *
 * 判据与 P5 §5.2 同一形状——**不是"标记一下"**。这里用真的 `JobManager` + 真子进程：
 * 替身能证明的只是"我们记得调用了某个方法"，而这条性质的全部内容恰恰是
 * "操作系统层面那个进程没了"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createNodeProcessRunner } from '@/node/process-runner';
import { createLocalBlobStore } from '@/store';
import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import { cancelJobsOnCascade } from '@/work/cancel-on-cascade';
import { createJobManager, type JobOutcome } from '@/work/job';
import { createWorkStore } from '@/work/store';
import { applyWorkOperation } from '@/work/tree';
import type { WorkItem, WorkStore } from '@/work/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Harness {
  readonly store: WorkStore;
  readonly outcomes: JobOutcome[];
  readonly jobs: ReturnType<typeof createJobManager>;
}

async function makeHarness(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-cascade-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const outcomes: JobOutcome[] = [];
  const jobs = createJobManager({
    shell: ['/bin/sh', '-c'],
    runner: createNodeProcessRunner(),
    blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
    cwd: root,
    env: { PATH: process.env.PATH ?? '' },
    lifecycleId: 'life-1',
    timeoutMs: 30_000,
    onFinished: (outcome) => {
      outcomes.push(outcome);
    },
  });
  return { store: cancelJobsOnCascade({ store: raw, jobs }), outcomes, jobs };
}

function parent(id: string): WorkItem {
  return {
    id,
    title: `父项 ${id}`,
    status: 'in_progress',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
  };
}

function jobChild(id: string, parentId: string, command: string): WorkItem {
  return {
    id,
    parentId,
    title: `作业 ${id}`,
    status: 'in_progress',
    scope: 'session',
    assignee: { kind: 'job', command },
    origin: { kind: 'model' },
    lifecycleId: 'life-1',
  };
}

/** 等到收场回调到手。轮询而不是定时：定时器写的用例在慢机器上会假红。 */
async function waitFor(outcomes: readonly JobOutcome[], timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (outcomes.length === 0) {
    if (Date.now() > deadline) {
      throw new Error('等作业收场超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('级联取消传导到进程', () => {
  it('父项被取消 → 子作业的进程真的没了，且结局记的是"已取消"', async () => {
    const harness = await makeHarness();
    await harness.store.apply([
      { kind: 'create', item: parent('p') },
      {
        kind: 'create',
        item: jobChild('j', 'p', `${process.execPath} -e "setTimeout(()=>{},30000)"`),
      },
    ]);
    harness.jobs.start(jobChild('j', 'p', `${process.execPath} -e "setTimeout(()=>{},30000)"`));
    expect(harness.jobs.list().map((job) => job.workId)).toEqual(['j']);

    // 取消父项：树把子项级联成 cancelled，装饰器据 `cascaded` 把进程掐掉。
    const result = await harness.store.apply([{ kind: 'update', id: 'p', status: 'cancelled' }]);
    await waitFor(harness.outcomes);

    expect(result.ok).toBe(true);
    // **判据是进程真的没了**：15 秒内收场，而那条命令本来要跑 30 秒。
    expect(harness.outcomes[0]?.status).toBe('cancelled');
    expect(harness.jobs.list()).toEqual([]);
  }, 25_000);

  it('只认被级联的那些：调用方自己显式改的那一项不由本层代劳', async () => {
    const harness = await makeHarness();
    await harness.store.apply([
      { kind: 'create', item: parent('p') },
      {
        kind: 'create',
        item: jobChild('j', 'p', `${process.execPath} -e "setTimeout(()=>{},2000)"`),
      },
    ]);
    harness.jobs.start(jobChild('j', 'p', `${process.execPath} -e "setTimeout(()=>{},2000)"`));

    // 直接取消作业项自己——这不是级联，装饰器不该插手（掐不掐是 `work_update` 那条路的事，
    // 它看得见调用者的意图，本层看不见）。
    const result = await harness.store.apply([{ kind: 'update', id: 'j', status: 'cancelled' }]);

    expect(result.ok).toBe(true);
    expect(result.ok && (result.cascaded ?? [])).toEqual([]);
    // 进程仍在跑：本层一个字都没做。
    expect(harness.jobs.list().map((job) => job.workId)).toEqual(['j']);
    harness.jobs.cancelAll();
  }, 20_000);

  it('写入被拒时一个进程都不掐——树上什么都没变，杀进程会造出最难排查的那种不一致', async () => {
    const harness = await makeHarness();
    await harness.store.apply([
      { kind: 'create', item: parent('p') },
      {
        kind: 'create',
        item: jobChild('j', 'p', `${process.execPath} -e "setTimeout(()=>{},2000)"`),
      },
    ]);
    harness.jobs.start(jobChild('j', 'p', `${process.execPath} -e "setTimeout(()=>{},2000)"`));

    // 父项置 done 会被终态不变量拒（子项还没了结）。
    const result = await harness.store.apply([{ kind: 'update', id: 'p', status: 'done' }]);

    expect(result.ok).toBe(false);
    expect(harness.jobs.list().map((job) => job.workId)).toEqual(['j']);
    harness.jobs.cancelAll();
  }, 20_000);
});
