import { openSessionLog } from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MEMBER_STARTED_FRAME, MEMBER_STATUS_FRAME } from '@/protocol/member-frames';
import { memberFramesOf } from './support/member-frames';

import type { AgentConfig } from '@core/composition/agent';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';
import {
  WORK_CONFIG_KEY,
  createWorkStoreFor,
  workConfigOf,
  workRunContribution,
  workStoreFor,
  type WorkExecutorAccess,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';

import { MEMBER_HISTORY_EVENT } from '@/member-history';
import { createMemberRegistry, type MemberRegistry } from '@/member-registry';
import { createTeamWorkExecutorProvider } from '@/work-executor';
import { memberAssignee, type TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { wiring } from './support/wiring';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '把这一稿交出去。',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer' },
    { name: '核查', expert: 'writer' },
  ],
};

interface GatedTransport extends ModelTransport {
  arrived(): Promise<void>;
  open(text: string): void;
}

function gatedTransport(): GatedTransport {
  let seen = false;
  let release!: (text: string) => void;
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  const waiters: (() => void)[] = [];
  return {
    id: 'gated',
    arrived: () =>
      seen
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            waiters.push(resolve);
          }),
    open: (text) => release(text),
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      seen = true;
      for (const notify of waiters.splice(0)) {
        notify();
      }
      const text = await gate;
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

interface Bench {
  readonly fixture: AgentFixture;
  readonly transport: GatedTransport;
  readonly runtime: { close(): Promise<void> | void };
  readonly store: WorkStore;
  readonly executors: WorkExecutorAccess;
  readonly lifecycleId: string;
  readonly members: MemberRegistry;
  readonly notices: { readonly code?: string; readonly level: string }[];
  readonly memberFailures: string[];
}

let bench: Bench | undefined;

afterEach(async () => {
  await bench?.runtime.close();
  await bench?.fixture.cleanup();
  bench = undefined;
});

async function makeBench(
  withExperts: boolean,
  instructionsFail = false,
  startedEventFails = false,
  decorateStore?: ((store: WorkStore) => WorkStore) | undefined,
): Promise<Bench> {
  const fixture = await makeAgentFixture({ attempts: [] });
  const transport = gatedTransport();
  const members = createMemberRegistry();
  const notices: { code?: string; level: string }[] = [];
  const memberFailures: string[] = [];
  const team = {
    actor: { team: TEAM.name, role: 'leader' as const },
    config: TEAM,
    execution: {
      ...(instructionsFail
        ? {
            instructions: () => {
              throw new Error('成员说明生成失败');
            },
          }
        : {}),
    },
    ...(withExperts ? { experts: fixture.workspace.experts } : {}),
  };
  const persisted = createWorkStoreFor(fixture.run);
  const configuredStore = decorateStore?.(persisted) ?? persisted;
  const base = {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    transport,
    retry: { baseDelayMs: 0, sleep: async () => {} },
    events: (event) => {
      if (startedEventFails && memberFramesOf([event])[0]?.type === MEMBER_STARTED_FRAME) {
        throw new Error('成员启动事件出口失败');
      }
      if (event.type === 'notice') {
        notices.push({
          ...(event.code === undefined ? {} : { code: event.code }),
          level: event.level,
        });
      }
      const frame = memberFramesOf([event])[0];
      if (frame?.type === MEMBER_STATUS_FRAME && frame.status === 'failed') {
        memberFailures.push(String(frame.workItemId));
      }
    },
    ...wiring({ team, work: { store: configuredStore } }),
  } as AgentConfig;
  const contribution = workRunContribution();
  const materialized = await contribution.materialize({
    workspace: fixture.workspace,
    experts: fixture.workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  const teamExecutorProvider = createTeamWorkExecutorProvider(() => members);
  const runtime = await contribution.attach?.({
    run: fixture.run,
    config: {
      ...base,
      extensions: {
        ...base.extensions,
        ...materialized.extensions,
        [WORK_CONFIG_KEY]: {
          ...(materialized.extensions?.[WORK_CONFIG_KEY] as object),
          ...(base.extensions?.[WORK_CONFIG_KEY] as object),
        },
      },
    },
    environment: {},
    input: async () => ({ outcome: 'cancelled' }),
    events: base.events ?? (() => undefined),
    extensionSlots: {
      consumers: () => [
        {
          owner: { id: '@topos/plugin-team', version: '0.0.1', generation: 1 },
          value: () => teamExecutorProvider,
          release() {},
        },
      ],
    },
  });
  if (runtime === undefined) {
    throw new Error('Work 运行贡献没有装配附件');
  }
  const config = runtime.config as AgentConfig;
  const agent = fixture.agent(config);
  if (runtime.ready === undefined) {
    throw new Error('Work 运行附件没有提供通用 ready 生命周期');
  }
  await runtime.ready(agent, config);
  const store = workStoreFor(fixture.run, config);
  const work = workConfigOf(config);
  const executors = work?.executorAccess;
  const lifecycleId = work?.lifecycleId;
  if (store === undefined || executors === undefined || lifecycleId === undefined) {
    await runtime.close();
    await fixture.cleanup();
    throw new Error('测试装配没有工作项存储');
  }
  return {
    fixture,
    transport,
    runtime,
    store,
    executors,
    lifecycleId,
    members,
    notices,
    memberFailures,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function item(id: string, member: string): WorkItem {
  return {
    id,
    title: `${id} fixture`,
    status: 'pending',
    scope: 'session',
    assignee: memberAssignee(TEAM.name, member),
    origin: { kind: 'model' },
  } as WorkItem;
}

async function seed(store: WorkStore, ...items: readonly WorkItem[]): Promise<void> {
  const result = await store.apply(items.map((one) => ({ kind: 'create', item: one })));
  expect(result.ok).toBe(true);
}

async function itemOf(store: WorkStore, id: string): Promise<WorkItem | undefined> {
  return (await store.load()).find((one) => one.id === id);
}

describe('Team 成员工作执行体', () => {
  it('成员执行期间改派后，旧成员的收尾不写进新负责人的工作项', async () => {
    bench = await makeBench(true);
    await seed(bench.store, item('w1', '撰稿'));
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await bench.transport.arrived();
    expect(
      (
        await bench.store.apply([
          { kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') },
        ])
      ).ok,
    ).toBe(true);

    bench.transport.open('旧负责人的结论');
    await vi.waitFor(() => {
      expect(bench?.notices.some((notice) => notice.code === 'topos.team.member-executor')).toBe(
        true,
      );
    });

    expect(await itemOf(bench.store, 'w1')).toMatchObject({
      status: 'in_progress',
      assignee: memberAssignee(TEAM.name, '核查'),
    });
  });

  it('成员执行期间改派后，取消新指派不误杀旧成员', async () => {
    bench = await makeBench(true);
    await seed(bench.store, item('w1', '撰稿'));
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await bench.transport.arrived();
    expect(
      (
        await bench.store.apply([
          { kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') },
        ])
      ).ok,
    ).toBe(true);

    expect(
      (
        await bench.store.apply([
          { kind: 'update', id: 'w1', status: 'cancelled', terminalReason: '取消新指派' },
        ])
      ).ok,
    ).toBe(true);

    const inFlightAfterCancel = bench.members.inFlight();
    bench.transport.open('旧成员结束');
    await vi.waitFor(() => expect(bench?.members.inFlight()).toEqual([]));
    expect(inFlightAfterCancel).toEqual([{ workId: 'w1', member: '撰稿' }]);
  });

  it('伪造的完整指派信封不能取消同标识旧成员', async () => {
    bench = await makeBench(true);
    const previous = { ...item('w1', '撰稿'), status: 'in_progress', attempt: 1 } as WorkItem;
    const ticket = bench.members.begin({ workId: 'w1', member: '撰稿' }, previous);
    const forged = {
      ...previous,
      assignee: {
        ...memberAssignee(TEAM.name, '撰稿'),
        params: { member: '撰稿', revision: 2 },
      },
    } as WorkItem;

    await bench.executors.cancel(forged, '伪信封取消');

    const aborted = ticket.signal.aborted;
    const inFlightAfterCancel = bench.members.inFlight();
    ticket.settle({ status: 'interrupted', reason: '测试清理' });
    expect(aborted).toBe(false);
    expect(inFlightAfterCancel).toEqual([{ workId: 'w1', member: '撰稿' }]);
  });

  it('同 lifecycle 同指派重开后，新 attempt 不误取消旧成员', async () => {
    bench = await makeBench(true);
    const previous = {
      ...item('w1', '撰稿'),
      status: 'in_progress',
      lifecycleId: 'same-life',
      attempt: 1,
    } as WorkItem;
    const ticket = bench.members.begin({ workId: 'w1', member: '撰稿' }, previous);
    const reopened = { ...previous, attempt: 2 } as WorkItem;
    const adopted = { ...previous, lifecycleId: 'other-life' } as WorkItem;

    expect(bench.members.matches(previous)).toBe(true);
    expect(bench.members.matches(reopened)).toBe(false);
    expect(bench.members.matches(adopted)).toBe(false);
    await bench.executors.cancel(reopened, '取消新轮');
    await bench.executors.cancel(adopted, '取消新运行时');
    expect(ticket.signal.aborted).toBe(false);

    ticket.settle({ status: 'interrupted', reason: '测试清理' });
  });

  it('真实启动的非标准指派信封可被同一份信封精确取消', async () => {
    bench = await makeBench(true);
    const assigned = {
      ...item('w1', '撰稿'),
      assignee: {
        ...memberAssignee(TEAM.name, '撰稿'),
        params: { member: '撰稿', revision: 2 },
      },
    } as WorkItem;
    await seed(bench.store, assigned);
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await bench.transport.arrived();
    const running = await itemOf(bench.store, 'w1');
    if (running === undefined) {
      throw new Error('测试未读到已启动的成员工作项');
    }

    await bench.executors.cancel(running, '取消这一次指派');

    expect(bench.members.inFlight()).toEqual([]);
    bench.transport.open('已取消的成员结束');
  });

  it('stillOwned 通过后、settler 首次读盘前重开同指派，旧结局不覆盖新 attempt', async () => {
    const settlerLoadEntered = deferred();
    const releaseSettlerLoad = deferred();
    const settlerWriteFinished = deferred();
    let rawStore!: WorkStore;
    let armed = false;
    let terminalLoads = 0;
    bench = await makeBench(true, false, false, (store) => {
      rawStore = store;
      return {
        async load() {
          if (armed) {
            terminalLoads += 1;
            // 1: 黑板写入前的归属检查；2: Team executor 的 stillOwned；
            // 3: Work settler 的首次读盘。闩锁必须放在 2 与 3 之间。
            if (terminalLoads === 3) {
              settlerLoadEntered.resolve();
              await releaseSettlerLoad.promise;
            }
          }
          return store.load();
        },
        async apply(operations: readonly WorkOperation[]) {
          const result = await store.apply(operations);
          if (
            operations.some(
              (operation) => operation.kind === 'update' && operation.status === 'done',
            )
          ) {
            settlerWriteFinished.resolve();
          }
          return result;
        },
      };
    });
    await seed(bench.store, item('w1', '撰稿'));
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await bench.transport.arrived();
    armed = true;
    bench.transport.open('旧负责人结论');
    await settlerLoadEntered.promise;
    expect((await rawStore.apply([{ kind: 'update', id: 'w1', status: 'cancelled' }])).ok).toBe(
      true,
    );
    expect((await rawStore.apply([{ kind: 'reopen', id: 'w1' }])).ok).toBe(true);
    expect((await rawStore.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok).toBe(
      true,
    );
    releaseSettlerLoad.resolve();
    await settlerWriteFinished.promise;
    await vi.waitFor(() =>
      expect(bench?.notices.some((notice) => notice.code === 'topos.team.member-executor')).toBe(
        true,
      ),
    );
    expect(await itemOf(bench.store, 'w1')).toMatchObject({
      status: 'in_progress',
      assignee: memberAssignee(TEAM.name, '撰稿'),
      attempt: 2,
    });
  });

  it('未改派时，真实成员执行体照常把工作项写成 done', async () => {
    bench = await makeBench(true);
    await seed(bench.store, item('w1', '撰稿'));
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await bench.transport.arrived();
    bench.transport.open('有效结论');

    await vi.waitFor(async () => {
      expect((await itemOf(bench!.store, 'w1'))?.status).toBe('done');
    });
    expect(bench.notices).toEqual([]);
  });

  it('真实成员执行体收尾时把历史卡封存进团长会话日志（回放靠它还原）', async () => {
    bench = await makeBench(true);
    await seed(bench.store, item('w1', '撰稿'));
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await bench.transport.arrived();
    bench.transport.open('有效结论');

    const run = bench.fixture.run;
    await vi.waitFor(async () => {
      const records = await openSessionLog({
        store: run.session.workspace.events,
        sessionId: run.session.sessionId,
      }).records();
      const history = records.filter(
        (record) =>
          record.value.type === 'extension' && record.value.extType === MEMBER_HISTORY_EVENT,
      );
      expect(history).toHaveLength(1);
      expect(history[0]?.value).toMatchObject({
        payload: { member: '撰稿', workItemId: 'w1', status: 'completed' },
        uiPresentation: { kind: 'descriptor' },
      });
    });
  });

  it('缺少 experts 时回滚失败并释放该成员的执行名额', async () => {
    bench = await makeBench(false);
    await seed(bench.store, item('w1', '撰稿'), item('w2', '撰稿'));
    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);

    await vi.waitFor(async () => {
      expect((await itemOf(bench!.store, 'w1'))?.status).toBe('failed');
    });
    expect(((await itemOf(bench.store, 'w1'))?.terminalReason ?? '').trim().length).toBeGreaterThan(
      0,
    );

    const next = await bench.store.apply([{ kind: 'update', id: 'w2', status: 'in_progress' }]);
    expect(next.ok).toBe(true);
    await vi.waitFor(async () => {
      expect((await itemOf(bench!.store, 'w2'))?.status).toBe('failed');
    });
    expect(
      bench.notices.filter((notice) => notice.code === 'topos.work.executor-stalled'),
    ).toHaveLength(2);
  });

  it('Team provider 用成员名册阻止 Work 覆盖仍在运行的同一项', async () => {
    bench = await makeBench(false);
    const running = {
      ...item('w1', '撰稿'),
      status: 'in_progress',
      lifecycleId: bench.lifecycleId,
      attempt: 1,
    } as WorkItem;
    const ticket = bench.members.begin({ workId: 'w1', member: '撰稿' }, running);
    await seed(bench.store, item('w1', '撰稿'));

    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await vi.waitFor(() => {
      expect(
        bench?.notices.some(
          (notice) => notice.code === 'topos.work.executor-stalled.rollback-skipped',
        ),
      ).toBe(true);
    });

    expect(await itemOf(bench.store, 'w1')).toMatchObject({ status: 'in_progress' });
    ticket.settle({ status: 'interrupted', reason: '测试清理' });
  });

  it('同标识同成员但完整指派已变化时不把旧成员误判为仍在执行', async () => {
    bench = await makeBench(false);
    const previous = { ...item('w1', '撰稿'), status: 'in_progress', attempt: 1 } as WorkItem;
    const ticket = bench.members.begin({ workId: 'w1', member: '撰稿' }, previous);
    const changed = {
      ...item('w1', '撰稿'),
      assignee: {
        ...memberAssignee(TEAM.name, '撰稿'),
        params: { member: '撰稿', revision: 2 },
      },
    } as WorkItem;
    await seed(bench.store, changed);

    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await vi.waitFor(async () => {
      expect((await itemOf(bench!.store, 'w1'))?.status).toBe('failed');
    });
    ticket.settle({ status: 'interrupted', reason: '测试清理' });
  });

  it('成员在登记前的启动异常统一交给 Work 回滚，并保留成员失败事件', async () => {
    bench = await makeBench(true, true);
    await seed(bench.store, item('w1', '撰稿'));

    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);
    await vi.waitFor(async () => {
      expect((await itemOf(bench!.store, 'w1'))?.status).toBe('failed');
    });
    expect(bench.members.inFlight()).toEqual([]);
    expect(bench.memberFailures).toEqual(['w1']);
  });

  it('成员登记后的启动异常会结算 ticket，再由 Work 安全回滚', async () => {
    bench = await makeBench(true, false, true);
    await seed(bench.store, item('w1', '撰稿'));

    expect(
      (await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }])).ok,
    ).toBe(true);

    await vi.waitFor(async () => {
      expect((await itemOf(bench!.store, 'w1'))?.status).toBe('failed');
    });
    expect(bench.members.inFlight()).toEqual([]);
    expect(bench.memberFailures).toEqual(['w1']);
  });
});
