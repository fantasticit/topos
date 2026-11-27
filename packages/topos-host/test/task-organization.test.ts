import { expect, it, vi } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
it('任务偏好CAS、标签增量关联和删除预览从真实RPC贯通', async () => {
  const f = await q1Fixture();
  try {
    const current = await f.rpc('task.organize.get', f.ref);
    const next = await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: current.revision,
      patch: { notificationsMuted: true, snooze: { kind: 'indefinite' } },
    });
    expect(next.notificationsMuted).toBe(true);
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
it('显示与语言偏好按用户模式隔离，语言切换不改回答语言', async () => {
  const f = await q1Fixture();
  try {
    const saved = await f.rpc('task.view-preferences.set', {
      mode: 'inbox',
      expectedRevision: 0,
      value: {
        style: 'card',
        sortBy: 'activity',
        groupBy: 'state',
        fields: ['time'],
        filters: { tagIds: [] },
      },
    });
    expect(saved.value.style).toBe('card');
    expect((await f.rpc('task.view-preferences.get', { mode: 'list' })).revision).toBe(0);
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
