import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@topos/core';
import type { PluginRunContribution } from '@topos/plugin-node-api';

import {
  WORK_CONFIG_KEY,
  WORK_EXECUTOR_SLOT,
  workConfigOf,
  workRunContribution,
  type WorkItem,
  type WorkStore,
} from '@/index';
import { closeWorkRuntimeResources, workStoreFor } from '@/runtime';
import { applyWorkOperations } from '@/tree';
import { WORK_ACTIVITY_EVENT, WORK_CARD_EVENT } from '@/wire/events';

import { makeAgentFixture, type AgentFixture, type FakeRunner } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

async function configWithStore(
  contribution: PluginRunContribution,
  store: WorkStore,
): Promise<Partial<AgentConfig>> {
  const materialized = await contribution.materialize({
    workspace: fixture!.workspace,
    experts: fixture!.workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  return {
    env: {},
    shell: ['/bin/sh', '-c'],
    extensions: {
      ...materialized.extensions,
      [WORK_CONFIG_KEY]: {
        ...(materialized.extensions?.[WORK_CONFIG_KEY] as object),
        store,
      },
    },
  };
}

describe('Work 运行附件释放事务', () => {
  it('运行结束时尚在执行的作业应能回写 cancelled 结局', async () => {
    const runner: FakeRunner = {
      calls: [],
      run: (request) =>
        new Promise((resolve) => {
          request.signal?.addEventListener(
            'abort',
            () => {
              resolve({
                exitCode: null,
                signal: 'SIGTERM',
                stdout: '',
                stderr: '',
                timedOut: false,
                outputTruncated: false,
              });
            },
            { once: true },
          );
        }),
    };
    fixture = await makeAgentFixture({ attempts: [], runner });
    const item: WorkItem = {
      id: 'job-1',
      title: 'fixture',
      status: 'in_progress',
      scope: 'session',
      assignee: { kind: 'job', command: 'true' },
      origin: { kind: 'model' },
      lifecycleId: 'owner',
      attempt: 1,
    };
    let items: readonly WorkItem[] = [];
    const store: WorkStore = {
      load: async () => items,
      apply: async (operations) => {
        const result = applyWorkOperations(items, operations);
        if (result.ok) {
          items = result.items;
        }
        return result;
      },
    };
    const contribution = workRunContribution();
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config: {
        ...(await configWithStore(contribution, store)),
        events: (event) => fixture!.events.push(event),
      },
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: (event) => fixture!.events.push(event),
      extensionSlots: { consumers: () => [] },
    });
    if (attachment === undefined) {
      throw new Error('Work 运行附件没有创建');
    }
    const published = workStoreFor(fixture.run, attachment.config);
    if (published === undefined) {
      throw new Error('Work 存储没有创建');
    }
    const created = await published.apply([{ kind: 'create', item }]);
    expect(created.ok).toBe(true);
    await workConfigOf(attachment.config)?.executorAccess?.dispatch(item);

    fixture.run.abort('用户手动停止');
    await attachment.close();

    expect(items[0]?.status).toBe('cancelled');
    const cards = fixture.events.flatMap((event) =>
      event.type === '$unknown' && event.unknownType === WORK_CARD_EVENT
        ? [
            (
              event.payload as {
                readonly display: {
                  readonly blocks: readonly {
                    readonly items: readonly { readonly mark: string }[];
                  }[];
                };
              }
            ).display,
          ]
        : [],
    );
    const activities = fixture.events.flatMap((event) =>
      event.type === '$unknown' && event.unknownType === WORK_ACTIVITY_EVENT
        ? [
            (
              event.payload as {
                readonly display: { readonly activity: { readonly status: string } };
              }
            ).display,
          ]
        : [],
    );
    expect(cards.at(-1)?.blocks[0]?.items[0]?.mark).toBe('stopped');
    expect(activities.at(-1)?.activity.status).toBe('stopped');
  });

  it('按 jobs→scope→notices 顺序 best-effort 释放并聚合三路错误', async () => {
    const timeline: string[] = [];
    const operation = closeWorkRuntimeResources({
      scope: {
        close: async () => {
          timeline.push('scope');
          throw new Error('scope-failed');
        },
      } as never,
      jobs: {
        close: async () => {
          timeline.push('jobs');
          throw new Error('jobs-failed');
        },
      } as never,
      notices: {
        drain: async () => {
          timeline.push('notices');
          throw new Error('notices-failed');
        },
      } as never,
    });

    const error = await operation.catch((reason: unknown) => reason);
    expect(timeline).toEqual(['jobs', 'scope', 'notices']);
    expect((error as AggregateError).errors.map((one) => (one as Error).message)).toEqual([
      'jobs-failed',
      'scope-failed',
      'notices-failed',
    ]);
  });

  it('job 先收尾后再关闭 scope，且重复 close 复用同一结局', async () => {
    const timeline: string[] = [];
    let finish!: () => void;
    let abortEntered!: () => void;
    const aborted = new Promise<void>((resolve) => {
      abortEntered = resolve;
    });
    const runner: FakeRunner = {
      calls: [],
      run: (request) =>
        new Promise((resolve) => {
          request.signal?.addEventListener(
            'abort',
            () => {
              timeline.push('job-abort');
              abortEntered();
              finish = () =>
                resolve({
                  exitCode: null,
                  signal: 'SIGTERM',
                  stdout: '',
                  stderr: '',
                  timedOut: false,
                  outputTruncated: false,
                });
            },
            { once: true },
          );
        }),
    };
    fixture = await makeAgentFixture({ attempts: [], runner });
    const item: WorkItem = {
      id: 'job-1',
      title: 'fixture',
      status: 'in_progress',
      scope: 'session',
      assignee: { kind: 'job', command: 'true' },
      origin: { kind: 'model' },
      lifecycleId: 'owner',
      attempt: 1,
    };
    const store: WorkStore = {
      load: async () => [item],
      apply: async () => {
        throw new Error('settlement-failed');
      },
    };
    const provider = {
      create: () => ({
        executors: { fixture: { start() {} } },
        dispose() {
          timeline.push('scope-dispose');
          throw new Error('scope-failed');
        },
      }),
    };
    const contribution = workRunContribution();
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config: await configWithStore(contribution, store),
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: () => undefined,
      extensionSlots: {
        consumers: (slot) =>
          slot === WORK_EXECUTOR_SLOT
            ? [
                {
                  owner: { id: '@fixture/failing', version: '1.0.0', generation: 1 },
                  value: () => provider,
                  release: () => timeline.push('scope-release'),
                },
              ]
            : [],
      },
    });
    if (attachment === undefined) {
      throw new Error('Work 运行附件没有创建');
    }
    await workConfigOf(attachment.config)?.executorAccess?.dispatch(item);

    const first = Promise.resolve(attachment.close()).catch((reason: unknown) => reason);
    await aborted;
    expect(timeline).toEqual(['job-abort']);
    let firstError: unknown;
    try {
      finish();
      firstError = await first;
    } finally {
      finish();
    }
    const secondError = await Promise.resolve(attachment.close()).catch(
      (reason: unknown) => reason,
    );
    expect(secondError).toBe(firstError);
    expect(firstError).toBeInstanceOf(AggregateError);
    expect((firstError as AggregateError).errors).toHaveLength(1);
  });
});
