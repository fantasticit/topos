/**
 * 流程 `[专家:x]` 那一步的执行体：**推进到进行中 → 专家真的被派出 → 结论回到账上、
 * 那一项落终态**。
 *
 * 用真的工作项存储、真的派发层（`dispatchingWorkStore`）与真的执行体注册表，只把
 * 「起子会话」换成一个可手动收尾的替身——要验的正是派发层、执行体、接手器、账本四块
 * 在一次 `work_update` 式的推进上接得上；任一块是假的，这条链就证明不了。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { ResolvedExpert } from '@core/expert/types';
import {
  applyWorkOperation,
  createWorkExecutorRegistry,
  createWorkStore,
  dispatchingWorkStore,
  rollbackStalledWorkDispatch,
  type StalledWorkDispatch,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import { createSubagentAdopter } from '@/adopt';
import {
  createSubagentRegistry,
  type SubagentLaunchOutcome,
  type SubagentRegistry,
} from '@/registry';
import { subagentAssignee, type SubagentReport } from '@/types';
import { createSubagentWorkExecutorProvider } from '@/work-executor';
import { SUBAGENT_DISPATCH_CHOICES } from '@/tools';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function openStore(): Promise<WorkStore> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-adopt-'));
  roots.push(root);
  return createWorkStore({
    session: {
      sessionId: 's1',
      streamId: 's1',
      store: createLocalEventStore({ root: path.join(root, 'session') }) as EventStore<unknown>,
    },
    workspaceStore: createLocalEventStore({ root }) as EventStore<unknown>,
    applyOperation: applyWorkOperation,
  });
}

const ANY_EXPERT = async (): Promise<ResolvedExpert> => ({}) as ResolvedExpert;

interface Harness {
  readonly work: WorkStore;
  readonly registry: SubagentRegistry;
  readonly launched: { readonly id: string; readonly expert: string; readonly task: string }[];
  readonly reports: SubagentReport[];
  readonly stalled: StalledWorkDispatch[];
  finish(id: string, outcome: SubagentLaunchOutcome): void;
}

async function makeHarness(
  adopterOptions: Partial<Parameters<typeof createSubagentAdopter>[0]> = {},
): Promise<Harness> {
  const raw = await openStore();
  const launched: { id: string; expert: string; task: string }[] = [];
  const finishers = new Map<string, (outcome: SubagentLaunchOutcome) => void>();
  const reports: SubagentReport[] = [];
  const registry = createSubagentRegistry({
    store: raw,
    lifecycleId: 'life-1',
    launch: (spec) => {
      launched.push({ id: spec.id, expert: spec.expert, task: spec.task });
      const done = new Promise<SubagentLaunchOutcome>((resolve) => finishers.set(spec.id, resolve));
      return {
        done,
        abort: (reason) => finishers.get(spec.id)?.({ ok: false, reason: reason ?? '' }),
      };
    },
    onSettled: (report) => {
      reports.push(report);
    },
  });
  const adopt = createSubagentAdopter({
    registry,
    resolveExpert: ANY_EXPERT,
    ...adopterOptions,
  });
  const run = {} as never;
  const provider = createSubagentWorkExecutorProvider(
    () => registry,
    () => adopt,
  );
  const stalled: StalledWorkDispatch[] = [];
  const executors = createWorkExecutorRegistry({
    executors: provider.create({ run, config: {} }).executors,
    onStalled: (problem) => {
      stalled.push(problem);
      void rollbackStalledWorkDispatch(raw, problem);
    },
  });
  return {
    work: dispatchingWorkStore({ store: raw, registry: executors }),
    registry,
    launched,
    reports,
    stalled,
    finish: (id, outcome) => finishers.get(id)?.(outcome),
  };
}

function step(over: Partial<WorkItem> = {}): WorkItem {
  return {
    id: 'step-1',
    title: '审一遍结算模块',
    detail: '只看退款路径',
    status: 'pending',
    scope: 'session',
    assignee: subagentAssignee('reviewer'),
    origin: { kind: 'workflow', ref: 'review' },
    ...over,
  };
}

async function statusOf(work: WorkStore, id: string): Promise<string | undefined> {
  return (await work.load()).find((one) => one.id === id)?.status;
}

async function until(probe: () => Promise<boolean>): Promise<void> {
  for (let tick = 0; tick < 500; tick += 1) {
    if (await probe()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('等到超时');
}

describe('专家项推进到进行中即派出专家', () => {
  it('推进 → 派出（任务即标题加说明）→ 专家收尾 → 那一项完成、结论进账', async () => {
    const harness = await makeHarness();
    await harness.work.apply([{ kind: 'create', item: step() }]);

    const entered = await harness.work.apply([
      { kind: 'update', id: 'step-1', status: 'in_progress' },
    ]);

    expect(entered.ok).toBe(true);
    expect(harness.stalled).toEqual([]);
    expect(harness.launched.map(({ id, expert }) => ({ id, expert }))).toEqual([
      { id: 'step-1', expert: 'reviewer' },
    ]);
    expect(harness.launched[0]?.task).toContain('审一遍结算模块');
    expect(harness.launched[0]?.task).toContain('只看退款路径');
    expect(harness.registry.list().map((one) => one.id)).toEqual(['step-1']);

    harness.finish('step-1', { ok: true, summary: '退款路径有一处重复扣款' });
    await harness.registry.waitFor();

    expect(await statusOf(harness.work, 'step-1')).toBe('done');
    expect(harness.reports.map((one) => ({ id: one.id, status: one.status }))).toEqual([
      { id: 'step-1', status: 'completed' },
    ]);
  });

  it('专家失败时那一项落 failed、原因进 terminalReason', async () => {
    const harness = await makeHarness();
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);

    harness.finish('step-1', { ok: false, reason: '读不到文件' });
    await harness.registry.waitFor();

    const settled = (await harness.work.load()).find((one) => one.id === 'step-1');
    expect(settled?.status).toBe('failed');
    expect(settled?.terminalReason).toBe('读不到文件');
  });

  it('失败之后重开再推进：重新派给同一位专家，原项上接着记账', async () => {
    const harness = await makeHarness();
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);
    harness.finish('step-1', { ok: false, reason: '读不到文件' });
    await harness.registry.waitFor();

    await harness.work.apply([{ kind: 'reopen', id: 'step-1' }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);

    expect(harness.launched.map((one) => one.id)).toEqual(['step-1', 'step-1']);
    harness.finish('step-1', { ok: true, summary: '找到了' });
    await harness.registry.waitFor();
    expect(await statusOf(harness.work, 'step-1')).toBe('done');
  });

  it('取消在飞的专家项会真的掐掉那位专家', async () => {
    const harness = await makeHarness();
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);

    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'cancelled' }]);
    await harness.registry.waitFor();

    expect(harness.registry.list()).toEqual([]);
    expect(await statusOf(harness.work, 'step-1')).toBe('cancelled');
  });

  it('用户在派发确认上不同意：一位专家都不起，那一项落 failed 并带着用户的说明', async () => {
    const harness = await makeHarness({
      ask: async () => ({ outcome: 'answered', value: '先别动结算' }),
    });
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);

    await until(async () => (await statusOf(harness.work, 'step-1')) === 'failed');
    expect(harness.launched).toEqual([]);
    expect(harness.stalled.map((one) => one.kind)).toEqual(['start-failed']);
    const failed = (await harness.work.load()).find((one) => one.id === 'step-1');
    expect(failed?.terminalReason).toContain('先别动结算');
    // 出路要可调用：点名的工具与那一格都真有（`work_update` 的 `reopen`）。
    expect(failed?.terminalReason).toMatch(/work_update/u);
    expect(failed?.terminalReason).toMatch(/reopen=true/u);
  });

  it('用户同意后照常派出', async () => {
    const harness = await makeHarness({
      ask: async () => ({ outcome: 'answered', choiceId: SUBAGENT_DISPATCH_CHOICES.yes }),
    });
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);

    expect(harness.launched.map((one) => one.id)).toEqual(['step-1']);
  });

  it('专家名解析不出时不派、那一项落 failed', async () => {
    const harness = await makeHarness({
      resolveExpert: async (name) => {
        throw new Error(`没有专家 ${name}`);
      },
    });
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);

    await until(async () => (await statusOf(harness.work, 'step-1')) === 'failed');
    expect(harness.launched).toEqual([]);
  });

  it('等待确认期间那一项被取消：回来之后不再派出', async () => {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const harness = await makeHarness({
      ask: async () => {
        await answered;
        return { outcome: 'answered', choiceId: SUBAGENT_DISPATCH_CHOICES.yes };
      },
    });
    await harness.work.apply([{ kind: 'create', item: step() }]);
    const entering = harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);
    await until(async () => (await statusOf(harness.work, 'step-1')) === 'in_progress');
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'cancelled' }]);
    answer();
    await entering;

    expect(harness.launched).toEqual([]);
    expect(await statusOf(harness.work, 'step-1')).toBe('cancelled');
  });

  it('已经在飞的那一项不会被再起一次', async () => {
    const harness = await makeHarness();
    await harness.work.apply([{ kind: 'create', item: step() }]);
    await harness.work.apply([{ kind: 'update', id: 'step-1', status: 'in_progress' }]);
    const running = (await harness.work.load()).find((one) => one.id === 'step-1');
    if (running === undefined) {
      throw new Error('夹具失败');
    }

    await expect(harness.registry.adopt(running)).rejects.toThrow();
    expect(harness.launched).toHaveLength(1);
  });
});
