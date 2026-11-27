import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { workshopControl } from '@/control.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it('正文修订冲突不覆盖，保存到工作区只调用一次公开写入入口', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-document-'));
  homes.push(home);
  const saveFile = vi.fn(async () => ({ path: 'uploads/note.md', bytes: 4 }));
  const c = {
    home,
    userId: 'local',
    runtime: createProcessContext({ home }),
    workspace: { rootOf: async () => home, saveFile },
  } as never;
  const call = (method: string, p: Record<string, unknown>) =>
    workshopControl.handle(c, method, { workspaceId: 'w', ...p });
  await call('document-draft.save', {
    id: 'draft',
    expectedRevision: 0,
    format: 'markdown',
    body: '正文',
    name: 'note.md',
  });
  await expect(
    call('document-draft.save', {
      id: 'draft',
      expectedRevision: 0,
      format: 'markdown',
      body: '旧草稿',
      name: 'note.md',
    }),
  ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  const receipt = await call('document-draft.publish', {
    id: 'draft',
    expectedRevision: 1,
    requestId: 'r',
  });
  expect(
    await call('document-draft.publish', { id: 'draft', expectedRevision: 1, requestId: 'r' }),
  ).toEqual(receipt);
  expect(saveFile).toHaveBeenCalledOnce();
});
