/**
 * 任务事实快照：只给普通任务列表要的事实（标签、最近活动），读取不动日志；
 * 收件箱删除后，四区分类与 `task.inbox.*` 不再存在。
 */
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { q1Fixture } from '@test/q1-fixture.js';

it('快照只给列表事实：标签与最近活动随真实数据变化，读取不写日志', async () => {
  const f = await q1Fixture();
  try {
    const before = await f.log.records();
    const first = (await f.rpc('task.attention.snapshot')).items;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ ref: f.ref, tagIds: [] });
    expect(
      Object.keys(first[0]!)
        .filter((key) => key !== 'activityAt')
        .sort(),
    ).toEqual(['activityRevision', 'ref', 'tagIds']);
    const tag = await f.rpc('task.tags.create', {
      name: '设计',
      colorToken: 'neutral',
      expectedRevision: 0,
    });
    await f.rpc('task.tags.attach', { ...f.ref, tagId: tag.id });
    await f.log.append([{ type: 'user.message', text: '继续', inputId: 'input-3' }]);
    const next = (await f.rpc('task.attention.snapshot')).items[0]!;
    expect(next.tagIds).toEqual([tag.id]);
    expect(next.activityRevision).toBeGreaterThan(first[0]!.activityRevision);
    expect((await f.log.records()).length).toBe(before.length + 1);
  } finally {
    await f.dispose();
  }
});

it('收件箱的唤回与完成方法已不存在', async () => {
  const f = await q1Fixture();
  try {
    for (const method of ['task.inbox.wake', 'task.inbox.complete']) {
      const answer = await dispatchControl(f.host, {
        jsonrpc: '2.0',
        id: 1,
        method,
        params: { ...f.ref },
      });
      expect(answer).toMatchObject({ error: { code: -32601 } });
    }
  } finally {
    await f.dispose();
  }
});
