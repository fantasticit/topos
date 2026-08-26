import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@core/composition/index';

import { WORK_CONFIG_KEY, workStoreFor, type WorkStore } from '@/index';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { force: true, recursive: true })));
});

function required(store: WorkStore | undefined): WorkStore {
  if (store === undefined) {
    throw new Error('工作项存储未装配');
  }
  return store;
}

describe('同一工作区的多运行写协调', () => {
  it('两个 RunContext 并发终结同一项时只接受一次，事件流仍可重放', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-work-concurrency-'));
    homes.push(home);
    const processContext = createProcessContext({ home });
    const workspace = await openWorkspaceContext(processContext, {
      userId: 'u1',
      workspaceId: 'w1',
    });
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const runA = beginRun(session, { runId: 'run-a' });
    const runB = beginRun(session, { runId: 'run-b' });
    const config = { extensions: { [WORK_CONFIG_KEY]: {} } };
    const first = required(workStoreFor(runA, config));
    const second = required(workStoreFor(runB, config));
    await first.apply([
      {
        kind: 'create',
        item: {
          id: 'shared-work',
          title: '同一项',
          status: 'pending',
          scope: 'workspace',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
      { kind: 'update', id: 'shared-work', status: 'in_progress' },
    ]);

    const outcomes = await Promise.all([
      first.apply([{ kind: 'update', id: 'shared-work', status: 'done' }]),
      second.apply([{ kind: 'update', id: 'shared-work', status: 'cancelled' }]),
    ]);

    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.filter((outcome) => !outcome.ok)).toMatchObject([
      { code: 'illegal-transition' },
    ]);
    expect((await second.load())[0]?.status).toMatch(/^(done|cancelled)$/u);
    runA.dispose();
    runB.dispose();
    session.dispose();
    workspace.dispose();
    processContext.dispose();
  });
});
