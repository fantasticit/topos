/**
 * **`workStoreFor` 那几层的装配顺序，哪一处真有后果。**
 *
 * 起因是一条**假注释**：`runtime.ts` 上写着「盖章在最外面……它在里面的话，落盘的记录上
 * 没有持有者」，读起来像一条裁决。复审实测把盖章层挪到最内层，本包 442 条用例**一条都
 * 不红**——因为盖章是一层纯粹的操作改写，只要它在链上任意一环，改写都会一路传到裸的
 * 那一份。那句论证没有任何东西支撑，注释已按实情改掉。
 *
 * 剩下的那半条**是真的**，本文件把它钉住：**帧先出、活后起**。它此前也没有用例——
 * 把发帧与派活两层对调，442 条同样全绿。
 *
 * ## 判据为什么是"顺序"而不是"发了没有 / 派了没有"
 *
 * 两层都在、都跑了，是既有用例已经覆盖的（`work-store-identity.test.ts` 守发帧，
 * `work-dispatch.test.ts` 守派活）。**对调之后那两条仍然全绿**：帧照发、活照派，
 * 只是先后反了。反了的后果全在界面上——`member.started` 跑在「这一项进了进行中」
 * 那一帧前面，用户看到的是"某个成员正在做一件还没开始的事"。所以判据只能落在
 * **同一条时间线上谁先谁后**。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig, Tool } from '@topos/core';
import type { AgentEvent } from '@core/protocol/events';
import { beginRun, type RunContext } from '@core/composition/index';
import type { PluginExtensionSlotAccess, PluginRunContribution } from '@topos/plugin-node-api';

import {
  WORK_CONFIG_KEY,
  mergeWorkCoordinationContribution,
  workConfigOf,
  workRunContribution,
  workStoreFor,
  workToolExtension,
} from '@/index';
import { createWorkExecutorRegistry, WORK_EXECUTOR_SLOT } from '@/executors';
import type { WorkItem } from '@/types';

import { makeAgentFixture, type AgentFixture, type FakeRunner } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

async function materializedConfig(
  contribution: PluginRunContribution,
  config: Partial<AgentConfig>,
): Promise<Partial<AgentConfig>> {
  const projected = await contribution.materialize({
    workspace: fixture!.workspace,
    experts: fixture!.workspace.experts,
    expertPackages: [],
  });
  return {
    ...config,
    extensions: { ...config.extensions, ...projected.extensions },
  };
}

/** 这条项指派给一个真有执行体的支，否则派发那一层根本不会被叫到。 */
const ITEM: WorkItem = {
  id: 'w1',
  title: '要被推进的那一项',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'job', command: 'echo hi' },
  origin: { kind: 'model' },
} as WorkItem;

/**
 * 一条**共用的时间线**：发帧与派活各往里追加一笔。
 *
 * 分成两个数组各自断言长度是测不出顺序的——那正是这两层对调之后仍然全绿的原因。
 */
async function makeTimeline(): Promise<readonly string[]> {
  fixture = await makeAgentFixture({ attempts: [] });
  const timeline: string[] = [];
  const executors = createWorkExecutorRegistry({
    onStalled: (one) => {
      throw new Error(`不该停摆：${one.kind} / ${one.workId}`);
    },
    executors: {
      job: {
        start: () => {
          timeline.push('派活');
        },
      },
    },
  });
  const store = workStoreFor(fixture.run, {
    extensions: { [WORK_CONFIG_KEY]: { executorAccess: executors, lifecycleId: 'life-1' } },
    events: (event: AgentEvent) => {
      if (event.type.startsWith('work.')) {
        timeline.push('发帧');
      }
    },
  });
  if (store === undefined) {
    throw new Error('装配没给出存储');
  }
  await store.apply([{ kind: 'create', item: ITEM }]);
  timeline.length = 0; // 建项那一轮的基线帧不是本用例要看的东西。
  await store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);
  return timeline;
}

describe('工作项存储的装配顺序', () => {
  it('只允许在 Work owner 基础快照上合并 Team 协调贡献', () => {
    const gate = () => undefined;
    const contribution = { assignees: [], gate };
    expect(mergeWorkCoordinationContribution({ lifecycleId: 'owner' }, contribution)).toEqual({
      lifecycleId: 'owner',
      assignees: [],
      gate,
    });
    expect(() => mergeWorkCoordinationContribution(undefined, contribution)).toThrowError(
      expect.objectContaining({ code: 'WORK_COORDINATION_CONTRIBUTION_INVALID' }),
    );
    expect(() =>
      mergeWorkCoordinationContribution({ lifecycleId: 'owner', job: {} }, contribution),
    ).toThrowError(expect.objectContaining({ code: 'WORK_COORDINATION_CONTRIBUTION_INVALID' }));
    expect(() =>
      mergeWorkCoordinationContribution({ lifecycleId: 'owner', assignees: [] }, contribution),
    ).toThrowError(expect.objectContaining({ code: 'WORK_COORDINATION_CONTRIBUTION_INVALID' }));
  });

  it('拒绝跨 generation 的 materialize/attach 快照且不创建执行槽副作用', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const materializer = workRunContribution();
    const attacher = workRunContribution();
    const config = await materializedConfig(materializer, {
      env: {},
      shell: ['/bin/sh', '-c'],
    });
    let slotReads = 0;

    await expect(
      attacher.attach?.({
        run: fixture.run,
        config,
        environment: {},
        input: async () => ({ outcome: 'cancelled' }),
        events: () => undefined,
        extensionSlots: {
          consumers: () => {
            slotReads += 1;
            return [];
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'WORK_GENERATION_SNAPSHOT_MISMATCH' });
    expect(slotReads).toBe(0);
    expect(fixture.runner.calls).toEqual([]);
  });

  it('同一 Work generation 跨 run 共用持有者，新 generation 换用新持有者', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const attach = async (
      contribution: ReturnType<typeof workRunContribution>,
      run: RunContext,
    ) => {
      const config = await materializedConfig(contribution, { env: {}, shell: ['/bin/sh', '-c'] });
      const attachment = await contribution.attach?.({
        run,
        config,
        environment: {},
        input: async () => ({ outcome: 'cancelled' }),
        events: () => undefined,
      });
      if (attachment === undefined) {
        throw new Error('Work 运行贡献没有装配附件');
      }
      return attachment;
    };
    const generation = workRunContribution();
    const first = await attach(generation, fixture.run);
    const nextRun = beginRun(fixture.session, { runId: 'r-generation-next' });
    const second = await attach(generation, nextRun);
    const replacement = await attach(workRunContribution(), nextRun);

    const firstId = workConfigOf(first.config)?.lifecycleId;
    expect(firstId).toEqual(expect.any(String));
    expect(workConfigOf(second.config)?.lifecycleId).toBe(firstId);
    expect(workConfigOf(replacement.config)?.lifecycleId).not.toBe(firstId);

    await replacement.close();
    await second.close();
    await first.close();
    nextRun.dispose();
  });

  /**
   * **对调两层就红**：那时时间线是 `['派活', '发帧']`。
   *
   * 断言整条时间线而不是"派活的下标大于发帧的下标"：后者在"某一层压根没跑"时
   * 会拿到 `-1`，于是一次真正的接线断裂可能反而绿着。
   */
  it('帧先出、活后起：界面看到"进了进行中"，才轮到执行体被叫起来', async () => {
    expect(await makeTimeline()).toEqual(['发帧', '派活']);
  });

  it('Work owner 从通用槽按运行物化执行体，附件关闭即撤销', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const started: string[] = [];
    const readied: string[] = [];
    const disposed: string[] = [];
    const slots: PluginExtensionSlotAccess = {
      consumers: (slot: string) =>
        slot === WORK_EXECUTOR_SLOT
          ? [
              {
                owner: { id: '@fixture/work-executor', version: '1.0.0', generation: 1 },
                value: () => ({
                  create: () => ({
                    executors: {
                      job: { start: (item: WorkItem) => started.push(item.id) },
                    },
                    ready: (agent: { readonly tools: readonly Tool[] }, config: AgentConfig) =>
                      readied.push(`${String(agent.tools.length)}:${config.modelName}`),
                    dispose: () => disposed.push('disposed'),
                  }),
                }),
                release() {},
              },
            ]
          : [],
    };
    const contribution = workRunContribution();
    const config = await materializedConfig(contribution, {});
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config,
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: () => undefined,
      extensionSlots: slots,
    });
    if (attachment === undefined) {
      throw new Error('Work 运行贡献没有装配附件');
    }
    const store = workStoreFor(fixture.run, attachment.config);
    if (store === undefined) {
      throw new Error('装配没给出存储');
    }
    await attachment.ready?.(
      { tools: [{ name: 'fixture-tool' }] } as never,
      {
        modelName: 'ready-model',
      } as never,
    );

    await store.apply([{ kind: 'create', item: ITEM }]);
    await store.apply([{ kind: 'update', id: ITEM.id, status: 'in_progress' }]);

    expect(started).toEqual([ITEM.id]);
    expect(readied).toEqual(['1:ready-model']);
    expect(workConfigOf(attachment.config)).not.toHaveProperty('executorScope');
    await attachment.close();
    await expect(store.load()).rejects.toMatchObject({ code: 'WORK_EXECUTOR_SCOPE_EXPIRED' });
    expect(disposed).toEqual(['disposed']);
  });

  it('Work owner 自己注册 job：真实运行附件派发后把进程结局写回同一棵树', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const contribution = workRunContribution();
    const config = await materializedConfig(contribution, {
      env: { PATH: '/usr/bin:/bin' },
      shell: ['/bin/sh', '-c'],
    });
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config,
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: () => undefined,
    });
    if (attachment === undefined) {
      throw new Error('Work 运行贡献没有装配附件');
    }
    const store = workStoreFor(fixture.run, attachment.config);
    if (store === undefined) {
      throw new Error('装配没给出存储');
    }

    await store.apply([{ kind: 'create', item: ITEM }]);
    await store.apply([{ kind: 'update', id: ITEM.id, status: 'in_progress' }]);
    const deadline = Date.now() + 5_000;
    for (;;) {
      const item = (await store.load()).find((one) => one.id === ITEM.id);
      if (item?.status === 'done') {
        break;
      }
      if (Date.now() > deadline) {
        throw new Error('等待 Work 自有 job 写回结局超时');
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(fixture.runner.calls).toContainEqual({
      argv: ['/bin/sh', '-c', 'echo hi'],
      cwd: fixture.workspaceRoot,
    });
    const [create] = workToolExtension()({
      run: fixture.run,
      config: attachment.config as AgentConfig,
      knownToolNames: () => [],
    });
    expect(create?.inputSchema.properties.assignee).toMatchObject({
      enum: ['self', 'job', 'user'],
    });
    expect(create?.inputSchema.properties).toHaveProperty('command');
    await attachment.close();
  });

  it('未注册 job 执行体时 schema 与 parser 同时隐藏 job', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const contribution = workRunContribution();
    const config = await materializedConfig(contribution, { env: {} });
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config,
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: () => undefined,
      extensionSlots: { consumers: () => [] },
    });
    if (attachment === undefined) {
      throw new Error('Work 运行贡献没有装配附件');
    }
    const [create] = workToolExtension()({
      run: fixture.run,
      config: attachment.config as AgentConfig,
      knownToolNames: () => [],
    });
    expect(create?.inputSchema.properties.assignee).toMatchObject({ enum: ['self', 'user'] });
    expect(create?.inputSchema.properties).not.toHaveProperty('command');
    await expect(
      create?.execute(
        { id: 'j-hidden', title: '不应启动', assignee: 'job', command: 'true' },
        {} as never,
      ),
    ).resolves.toMatchObject({ ok: false });
    await attachment.close();
  });

  it('job 的 owner 是 run：run close 中止并等待本轮 job，下一 run 可重新取得同一 dispatch key', async () => {
    const signals: AbortSignal[] = [];
    const releases: (() => void)[] = [];
    let settled = 0;
    const runner: FakeRunner = {
      calls: [],
      run: (request) =>
        new Promise<{
          exitCode: null;
          signal: string;
          stdout: string;
          stderr: string;
          timedOut: false;
          outputTruncated: false;
        }>((resolve) => {
          const { signal } = request;
          if (signal === undefined) {
            throw new Error('job 必须带 run-owned 中止信号');
          }
          signals.push(signal);
          signal.addEventListener(
            'abort',
            () => {
              releases.push(() => {
                settled += 1;
                resolve({
                  exitCode: null,
                  signal: 'SIGTERM',
                  stdout: '',
                  stderr: '',
                  timedOut: false,
                  outputTruncated: false,
                });
              });
            },
            { once: true },
          );
        }),
    };
    fixture = await makeAgentFixture({ attempts: [], runner });
    const contribution = workRunContribution();
    const attach = async (run: RunContext) => {
      const config = await materializedConfig(contribution, {
        env: {},
        shell: ['/bin/sh', '-c'],
      });
      const attachment = await contribution.attach?.({
        run,
        config,
        environment: {},
        input: async () => ({ outcome: 'cancelled' }),
        events: () => undefined,
        extensionSlots: { consumers: () => [] },
      });
      if (attachment === undefined) {
        throw new Error('Work 运行贡献没有装配附件');
      }
      return attachment;
    };
    const first = await attach(fixture.run);
    await workConfigOf(first.config)?.executorAccess?.dispatch(ITEM);

    let firstClosed = false;
    const closingFirst = Promise.resolve(first.close()).then(() => {
      firstClosed = true;
    });
    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve();
    }
    expect(signals[0]?.aborted).toBe(true);
    expect(firstClosed).toBe(false);
    releases[0]?.();
    await closingFirst;
    expect(settled).toBe(1);

    const nextRun = beginRun(fixture.session, { runId: 'r2' });
    const second = await attach(nextRun);
    await workConfigOf(second.config)?.executorAccess?.dispatch(ITEM);
    expect(signals).toHaveLength(2);
    const closingSecond = second.close();
    await Promise.resolve();
    releases[1]?.();
    await closingSecond;
    nextRun.dispose();
    expect(settled).toBe(2);
  });
});
