import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { scopedDocuments } from '@topos/plugin-node-api';
import { developmentControl } from '@/control.js';
it('恢复目录只返回当前工作区的本机记录', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'owner-list-'));
  try {
    const c = {
      home,
      userId: 'local',
      runtime: createProcessContext({ home }),
      workspace: { rootOf: async () => home },
      sessions: { exists: async () => true },
    };
    const store = scopedDocuments(c as never, 'development-workbench');
    await store.write('visible', 0, {
      workspaceId: 'current',
      parentSessionId: 'parent',
      state: 'awaiting-review',
    });
    await store.write('outside', 0, {
      workspaceId: 'other',
      parentSessionId: 'parent',
      state: 'awaiting-review',
    });
    const result = (await developmentControl.handle(c as never, 'development.records', {
      workspaceId: 'current',
      parentSessionId: 'parent',
    })) as { id: string }[];
    expect(result.map((one) => one.id)).toEqual(['visible']);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
