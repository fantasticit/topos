import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';

import { createMemoryRepositoryFor, createMemoryStoreFor } from '@/runtime';

import { dropHome, makeHome } from './support/composition';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

async function fixture() {
  const home = await makeHome('memory-repository-runtime');
  homes.push(home);
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, { userId: 'user-1', workspaceId: 'ws-1' });
  const session = openSessionContext(workspace, { sessionId: 'session-1' });
  return {
    process,
    workspace,
    first: beginRun(session, { runId: 'run-1' }),
    second: beginRun(session, { runId: 'run-2' }),
  };
}

describe('运行级记忆隔离', () => {
  it('V2 仓储在同一会话内共享会话记忆，但每个 RunContext 独占运行记忆', async () => {
    const { first, second } = await fixture();
    const firstRepository = createMemoryRepositoryFor(first);
    const secondRepository = createMemoryRepositoryFor(second);

    await firstRepository.create({ scope: 'session', text: '会话事实' });
    await firstRepository.create({ scope: 'run', text: '运行一事实' });
    await secondRepository.create({ scope: 'run', text: '运行二事实' });

    expect(createMemoryRepositoryFor(first)).toBe(firstRepository);
    expect((await secondRepository.list('session')).map((record) => record.text)).toEqual([
      '会话事实',
    ]);
    expect((await firstRepository.list('run')).map((record) => record.text)).toEqual([
      '运行一事实',
    ]);
    expect((await secondRepository.list('run')).map((record) => record.text)).toEqual([
      '运行二事实',
    ]);
  });

  it('宿主重新打开同一会话上下文后仍共享会话级记忆', async () => {
    const { workspace, first } = await fixture();
    const firstRepository = createMemoryRepositoryFor(first);
    await firstRepository.create({ scope: 'session', text: '跨提交保留的会话事实' });

    const reopened = openSessionContext(workspace, { sessionId: 'session-1' });
    const nextRun = beginRun(reopened, { runId: 'run-next-submit' });
    const nextRepository = createMemoryRepositoryFor(nextRun);

    expect((await nextRepository.list('session')).map((record) => record.text)).toEqual([
      '跨提交保留的会话事实',
    ]);
    expect(await nextRepository.list('run')).toEqual([]);
  });

  it('兼容存储同样不再把两个并发运行放进同一只运行级桶', async () => {
    const { first, second } = await fixture();
    const firstStore = createMemoryStoreFor(first);
    const secondStore = createMemoryStoreFor(second);

    await firstStore.write({ scope: 'session', text: '共享会话事实' });
    await firstStore.write({ scope: 'run', text: '只属于运行一' });
    await secondStore.write({ scope: 'run', text: '只属于运行二' });

    expect((await secondStore.list('session')).map((record) => record.text)).toEqual([
      '共享会话事实',
    ]);
    expect((await firstStore.list('run')).map((record) => record.text)).toEqual(['只属于运行一']);
    expect((await secondStore.list('run')).map((record) => record.text)).toEqual(['只属于运行二']);
  });
});
