import { expect, it, vi } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
it('用户置顶由宿主持久化：可置顶、可取消，进任务事实快照，非布尔值拒收', async () => {
  const f = await q1Fixture();
  try {
    const current = await f.rpc('task.organize.get', f.ref);
    expect(current.pinned).toBe(false);
    expect((await f.rpc('task.attention.snapshot')).items[0]?.pinned).toBeUndefined();
    const pinned = await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: current.revision,
      patch: { pinned: true },
    });
    expect(pinned.pinned).toBe(true);
    expect((await f.rpc('task.organize.get', f.ref)).pinned).toBe(true);
    expect((await f.rpc('task.attention.snapshot')).items[0]?.pinned).toBe(true);
    await expect(
      f.rpc('task.organize.patch', {
        ...f.ref,
        expectedRevision: pinned.revision,
        patch: { pinned: 'yes' },
      }),
    ).rejects.toMatchObject({ data: { code: 'INVALID_PARAMS' } });
    const unpinned = await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: pinned.revision,
      patch: { pinned: false },
    });
    expect(unpinned.pinned).toBe(false);
    expect((await f.rpc('task.attention.snapshot')).items[0]?.pinned).toBeUndefined();
  } finally {
    await f.dispose();
  }
});
it('任务偏好CAS、标签增量关联和删除预览从真实RPC贯通', async () => {
  const f = await q1Fixture();
  try {
    const current = await f.rpc('task.organize.get', f.ref);
    const next = await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: current.revision,
      patch: { notificationsMuted: true },
    });
    expect(next.notificationsMuted).toBe(true);
    // 收件箱删除后，延期与已读位置不再是可写字段。
    for (const patch of [{ snooze: { kind: 'indefinite' } }, { readThroughActivity: 1 }]) {
      await expect(
        f.rpc('task.organize.patch', { ...f.ref, expectedRevision: next.revision, patch }),
      ).rejects.toMatchObject({ data: { code: 'INVALID_PARAMS' } });
    }
    await expect(
      f.rpc('task.organize.patch', {
        ...f.ref,
        expectedRevision: current.revision,
        patch: { notificationsMuted: false },
      }),
    ).rejects.toBeDefined();
    const tag = await f.rpc('task.tags.create', {
      name: '设计',
      colorToken: 'neutral',
      expectedRevision: 0,
    });
    await f.rpc('task.tags.attach', { ...f.ref, tagId: tag.id });
    expect((await f.rpc('task.organize.get', f.ref)).tagIds).toEqual([tag.id]);
    const preview = await f.rpc('task.tags.delete.preview', { tagId: tag.id });
    expect(preview.affectedCount).toBe(1);
    await f.rpc('task.tags.delete.commit', { token: preview.token });
    expect((await f.rpc('task.organize.get', f.ref)).tagIds).toEqual([]);
    expect((await f.rpc('task.history.read', f.ref)).messages).toHaveLength(4);
  } finally {
    await f.dispose();
  }
});
it('显示偏好只有列表一种模式，语言切换不改回答语言', async () => {
  const f = await q1Fixture();
  try {
    const value = {
      style: 'card',
      sortBy: 'activity',
      groupBy: 'state',
      fields: ['time'],
      filters: { tagIds: [] },
    };
    const saved = await f.rpc('task.view-preferences.set', {
      mode: 'list',
      expectedRevision: 0,
      value,
    });
    expect(saved.value.style).toBe('card');
    expect((await f.rpc('task.view-preferences.get', { mode: 'list' })).revision).toBe(1);
    for (const call of [
      f.rpc('task.view-preferences.get', { mode: 'inbox' }),
      f.rpc('task.view-preferences.set', { mode: 'inbox', expectedRevision: 0, value }),
    ]) {
      await expect(call).rejects.toMatchObject({ data: { code: 'INVALID_VIEW_MODE' } });
    }
    const locale = await f.rpc('locale.preferences.set', { expectedRevision: 0, requested: 'en' });
    expect(locale.requested).toBe('en');
    expect(locale.effectiveLocale).toBe('zh-CN');
    expect((await f.rpc('desktop.task-preferences.read')).answerLanguage).not.toBe('en');
    await expect(
      f.rpc('locale.preferences.set', { expectedRevision: 1, requested: 'unrecognized' }),
    ).rejects.toBeDefined();
  } finally {
    await f.dispose();
  }
});

it('英文系统环境下首次读取仍使用简体中文，旧语言请求只保留记录', async () => {
  const actual = new Intl.DateTimeFormat().resolvedOptions();
  const system = vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...actual, locale: 'en-US' });
  const f = await q1Fixture();
  try {
    const defaults = await f.rpc('locale.preferences.get');
    expect(defaults.requested).toBe('zh-CN');
    expect(defaults.effectiveLocale).toBe('zh-CN');
    const legacy = await f.rpc('locale.preferences.set', {
      expectedRevision: 0,
      requested: 'system',
    });
    expect(legacy.requested).toBe('system');
    expect(legacy.effectiveLocale).toBe('zh-CN');
  } finally {
    await f.dispose();
    system.mockRestore();
  }
});
