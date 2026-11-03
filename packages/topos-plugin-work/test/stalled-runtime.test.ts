import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentEvent } from '@topos/core/protocol';
import type { PluginExtensionSlotAccess } from '@topos/plugin-node-api';

import {
  applyWorkOperations,
  WORK_CONFIG_KEY,
  WORK_EXECUTOR_SLOT,
  workRunContribution,
  workStoreFor,
  type WorkExecutorProvider,
  type WorkItem,
  type WorkStore,
} from '@/index';

import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';

const ITEM: WorkItem = {
  id: 'w1',
  title: 'fixture',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'extension', extKind: 'fixture.executor', params: { role: 'writer' } },
  origin: { kind: 'model' },
} as WorkItem;

let fixture: AgentFixture | undefined;
let close: (() => Promise<void> | void) | undefined;

afterEach(async () => {
  await close?.();
  await fixture?.cleanup();
  close = undefined;
  fixture = undefined;
});

function slots(provider?: WorkExecutorProvider): PluginExtensionSlotAccess {
  return {
    consumers: (slot) =>
      slot === WORK_EXECUTOR_SLOT && provider !== undefined
        ? [
            {
              owner: { id: '@fixture/executor', version: '1.0.0', generation: 1 },
              value: () => provider,
              release() {},
            },
          ]
        : [],
  };
}

async function attach(options: {
  readonly provider?: WorkExecutorProvider;
  readonly store?: WorkStore;
  readonly throwNotices?: boolean;
}): Promise<{ readonly store: WorkStore; readonly notices: AgentEvent[] }> {
  fixture = await makeAgentFixture({ attempts: [] });
  const notices: AgentEvent[] = [];
  const contribution = workRunContribution();
  const materialized = await contribution.materialize({
    workspace: fixture.workspace,
    experts: fixture.workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  const ownerConfig = materialized.extensions?.[WORK_CONFIG_KEY] as object;
  const attachment = await contribution.attach?.({
    run: fixture.run,
    config: {
      extensions: {
        ...materialized.extensions,
        [WORK_CONFIG_KEY]:
          options.store === undefined ? ownerConfig : { ...ownerConfig, store: options.store },
      },
    },
    environment: {},
    input: async () => ({ outcome: 'cancelled' }),
    events: (event) => {
      notices.push(event);
      if (options.throwNotices === true && event.type === 'notice') {
        throw new Error('NOTICE_SINK_FAILED');
      }
    },
    extensionSlots: slots(options.provider),
  });
  if (attachment === undefined) {
    throw new Error('Work 运行贡献没有装配附件');
  }
  close = attachment.close;
  const store = workStoreFor(fixture.run, attachment.config);
  if (store === undefined) {
    throw new Error('Work 运行贡献没有装配存储');
  }
  return { store, notices };
}

async function start(store: WorkStore): Promise<void> {
  expect((await store.apply([{ kind: 'create', item: ITEM }])).ok).toBe(true);
  expect((await store.apply([{ kind: 'update', id: ITEM.id, status: 'in_progress' }])).ok).toBe(
    true,
  );
}

function noticeWith(
  notices: readonly AgentEvent[],
  code: string,
): Extract<AgentEvent, { type: 'notice' }> | undefined {
  return notices.find(
    (event): event is Extract<AgentEvent, { type: 'notice' }> =>
      event.type === 'notice' && event.code === code,
  );
}

describe('Work 运行时统一收口停摆派发', () => {
  it('未登记执行体时异步把仍属本次派发的项写成 failed', async () => {
    const harness = await attach({});

    await start(harness.store);

    await vi.waitFor(async () => {
      expect((await harness.store.load()).find((item) => item.id === ITEM.id)?.status).toBe(
        'failed',
      );
    });
    const failed = (await harness.store.load()).find((item) => item.id === ITEM.id);
    expect(failed?.terminalReason).toBe('没有登记可用的执行体');
    expect(noticeWith(harness.notices, 'topos.work.executor-stalled')).toBeDefined();
    expect(noticeWith(harness.notices, 'topos.work.executor-stalled')?.message).not.toContain(
      'fixture.executor',
    );
  });

  it('启动失败但执行体仍在运行时保留进行中，并在跳过诊断中保留首因', async () => {
    const reason = '成员登记后父运行失活';
    const harness = await attach({
      provider: {
        create: () => ({
          executors: {
            'fixture.executor': {
              start: () => {
                throw new Error(reason);
              },
              isRunning: () => true,
            },
          },
          dispose() {},
        }),
      },
    });

    await start(harness.store);

    await vi.waitFor(() => {
      expect(
        noticeWith(harness.notices, 'topos.work.executor-stalled.rollback-skipped'),
      ).toBeDefined();
    });
    expect((await harness.store.load()).find((item) => item.id === ITEM.id)?.status).toBe(
      'in_progress',
    );
    expect(
      noticeWith(harness.notices, 'topos.work.executor-stalled.rollback-skipped')?.message,
    ).toContain(reason);
  });

  it('失败终态写入被拒时不谎报成功，并同时保留启动与写入原因', async () => {
    const rejection = '权威存储拒绝失败终态';
    let items: readonly WorkItem[] = [];
    const guarded: WorkStore = {
      load: () => Promise.resolve(items),
      apply: (operations) => {
        if (
          operations.some(
            (operation) => operation.kind === 'update' && operation.status === 'failed',
          )
        ) {
          return Promise.resolve({
            ok: false as const,
            code: 'illegal-transition' as const,
            message: rejection,
          });
        }
        const result = applyWorkOperations(items, operations);
        if (result.ok) {
          items = result.items;
        }
        return Promise.resolve(result);
      },
    };
    const reason = '执行体启动失败';
    const harness = await attach({
      store: guarded,
      provider: {
        create: () => ({
          executors: {
            'fixture.executor': {
              start: () => {
                throw new Error(reason);
              },
              isRunning: () => false,
            },
          },
          dispose() {},
        }),
      },
    });

    await start(harness.store);

    await vi.waitFor(() => {
      expect(
        noticeWith(harness.notices, 'topos.work.executor-stalled.rollback-rejected'),
      ).toBeDefined();
    });
    expect((await harness.store.load()).find((item) => item.id === ITEM.id)?.status).toBe(
      'in_progress',
    );
    const message = noticeWith(
      harness.notices,
      'topos.work.executor-stalled.rollback-rejected',
    )?.message;
    expect(message).toContain(reason);
    expect(message).toContain(rejection);
  });

  it('close 等待已发起的回滚完成，原派发写入不等待且通知出口抛错不阻断排空', async () => {
    let items: readonly WorkItem[] = [];
    const timeline: string[] = [];
    let entered!: () => void;
    let release!: () => void;
    const rollbackEntered = new Promise<void>((resolve) => (entered = resolve));
    const rollbackGate = new Promise<void>((resolve) => (release = resolve));
    const raw: WorkStore = {
      load: async () => items,
      apply: async (operations) => {
        if (
          operations.some(
            (operation) => operation.kind === 'update' && operation.status === 'failed',
          )
        ) {
          entered();
          await rollbackGate;
        }
        const result = applyWorkOperations(items, operations);
        if (result.ok) {
          items = result.items;
        }
        if (
          operations.some(
            (operation) => operation.kind === 'update' && operation.status === 'failed',
          )
        ) {
          timeline.push('rollback-written');
        }
        return result;
      },
    };
    const disposed = vi.fn(() => {
      timeline.push('disposed');
    });
    const harness = await attach({
      store: raw,
      throwNotices: true,
      provider: {
        create: () => ({ executors: {}, dispose: disposed }),
      },
    });

    await start(harness.store);
    await rollbackEntered;
    const closing = Promise.resolve(close?.());
    close = undefined;

    release();
    await closing;
    expect(disposed).toHaveBeenCalledOnce();
    expect(timeline).toEqual(['rollback-written', 'disposed']);
    expect(items.find((entry) => entry.id === ITEM.id)?.status).toBe('failed');
  });

  it('取消已落盘后执行体停止失败，通知出口抛错不把成功写入伪报成失败', async () => {
    const harness = await attach({
      throwNotices: true,
      provider: {
        create: () => ({
          executors: {
            'fixture.executor': {
              start() {},
              cancel() {
                throw new Error('EXECUTOR_CANCEL_FAILED');
              },
            },
          },
          dispose() {},
        }),
      },
    });
    await start(harness.store);

    const result = await harness.store.apply([
      { kind: 'update', id: ITEM.id, status: 'cancelled' },
    ]);

    expect(result.ok).toBe(true);
    expect((await harness.store.load()).find((item) => item.id === ITEM.id)?.status).toBe(
      'cancelled',
    );
    expect(noticeWith(harness.notices, 'topos.work.executor-cancel-failed')).toBeDefined();
  });
});
