import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  createProcessContext,
  mutateSystemConfig,
  openWorkspaceContext,
  registerWorkspaceEntry,
  type ProcessContext,
} from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { createCliWorkspaceReader } from '@/commands/plugin-workspace-reader.js';

const roots: string[] = [];
const processes: ProcessContext[] = [];

afterEach(async () => {
  processes.splice(0).forEach((one) => one.dispose());
  await Promise.all(roots.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function setup(ids: readonly string[]): Promise<ProcessContext> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-ws-reader-'));
  roots.push(home);
  const runtime = createProcessContext({ home });
  processes.push(runtime);
  for (const id of ids) {
    (await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: id })).dispose();
  }
  return runtime;
}

describe('命令行工作区只读端口', () => {
  it('list 只给可见工作区，隐藏的不在其中但仍可按标识解析', async () => {
    const runtime = await setup(['w1', 'w2', 'w3']);
    await mutateSystemConfig(runtime.docs, (config) => ({
      config: registerWorkspaceEntry(config, { id: 'w3', name: '隐藏的', hidden: true }),
      result: undefined,
    }));
    const reader = createCliWorkspaceReader(runtime, 'u1');

    expect((await reader.list?.())?.map((row) => row.id)).toEqual(['w1', 'w2']);
    expect((await reader.contextOf?.('w3'))?.scope.dir).toContain('w3');
    reader.close();
  });

  it('登记过显示名的工作区以登记名为准', async () => {
    const runtime = await setup(['w1']);
    await mutateSystemConfig(runtime.docs, (config) => ({
      config: registerWorkspaceEntry(config, { id: 'w1', name: '主工作区' }),
      result: undefined,
    }));
    const reader = createCliWorkspaceReader(runtime, 'u1');

    expect(await reader.list?.()).toEqual([{ id: 'w1', name: '主工作区' }]);
    reader.close();
  });
});
