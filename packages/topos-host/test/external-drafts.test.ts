import { expect, it } from 'vitest';
import { userDocKey } from '@topos/core';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import {
  externalAvailability,
  readExternalDrafts,
  saveRemoteDraft,
  saveTaskShareDraft,
  removeTaskShareDraft,
} from '@/external-drafts.js';

it('草稿按用户原子修订、旧版本拒绝，不产生任何服务成功状态', async () => {
  await withLocalHost(async (host) => {
    const availability = externalAvailability();
    expect(availability.status).toBe('not-connected');
    expect(await saveRemoteDraft(host, { revision: 0, selectedSourceKeys: [] })).toMatchObject({
      revision: 1,
      selectedSourceKeys: [],
    });
    await expect(
      saveRemoteDraft(host, { revision: 0, selectedSourceKeys: [] }),
    ).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    await expect(
      saveRemoteDraft(host, { revision: 1, selectedSourceKeys: [], userId: 'other' }),
    ).rejects.toBeDefined();
    await expect(
      saveRemoteDraft(host, { revision: 1, selectedSourceKeys: ['missing'] }),
    ).rejects.toBeDefined();
    expect((await readExternalDrafts(host)).remote.revision).toBe(1);
    await host.process.docs.write(userDocKey(host.userId, 'desktop-remote-draft.json'), '{');
    await expect(readExternalDrafts(host)).rejects.toMatchObject({
      code: 'LOCAL_DOCUMENT_UNREADABLE',
    });
  });
});

it('共享只保存真实任务的只读意图，结果提供方缺席时不能伪造引用', async () => {
  await withLocalHost(async (host) => {
    await host.createWorkspace('w1', '工作区');
    await host.createSession('s1', 'w1');
    const draft = {
      revision: 0,
      workspaceId: 'w1',
      sessionId: 's1',
      access: 'read-only',
      validityDays: 7,
      includeResultRefs: [],
    };
    await expect(
      saveTaskShareDraft(host, { ...draft, sessionId: 'missing' }),
    ).rejects.toBeDefined();
    await expect(
      saveTaskShareDraft(host, { ...draft, includeResultRefs: ['fake'] }),
    ).rejects.toBeDefined();
    expect(await saveTaskShareDraft(host, draft)).toMatchObject({ revision: 1 });
    expect((await readExternalDrafts(host)).shared.drafts).toHaveLength(1);
    await removeTaskShareDraft(host, { revision: 1, workspaceId: 'w1', sessionId: 's1' });
    expect((await readExternalDrafts(host)).shared.drafts).toEqual([]);
    expect(await host.listSessions('w1')).toHaveLength(1);
  });
});
