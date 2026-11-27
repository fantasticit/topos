import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { localMailControl } from '@/local-drafts.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it('本机草稿按工作区隔离、修订冲突保留原文且不提供发送能力', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-mail-draft-'));
  homes.push(home);
  const c = {
    home,
    runtime: createProcessContext({ home }),
    userId: 'local',
    workspace: { rootOf: async () => home },
  } as never;
  const params = {
    workspaceId: 'w',
    id: 'a',
    expectedRevision: 0,
    to: '',
    subject: '待核对',
    body: '正文',
  };
  await localMailControl.handle(c, 'mail-draft.save', params);
  await expect(
    localMailControl.handle(c, 'mail-draft.save', { ...params, body: '过期修改' }),
  ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect(await localMailControl.handle(c, 'mail-draft.read', params)).toMatchObject({
    revision: 1,
    value: { body: '正文', state: 'local-draft' },
  });
  expect(await localMailControl.handle(c, 'mail-draft.list', { workspaceId: 'other' })).toEqual([]);
  await expect(
    localMailControl.handle(c, 'mail-draft.read', { ...params, workspaceId: 'other' }),
  ).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  expect(await localMailControl.handle(c, 'mail-draft.availability', {})).toMatchObject({
    send: false,
    state: 'unconnected',
  });
});
