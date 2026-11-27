import { expect, it } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
it('检索跨未加载正文，修订后旧命中立即退出，旧游标不能跨代使用', async () => {
  const f = await q1Fixture();
  try {
    const query = { query: '回答', pageSize: 1 };
    const result = await f.rpc('history.search', query);
    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    const state = await f.rpc('task.history.read', f.ref);
    const target = state.messages.find((m) => m.text === '保留第一轮回答');
    const preview = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: target!.anchor,
      operation: 'delete-message',
    });
    await f.rpc('task.history.commit', {
      ...f.ref,
      previewId: preview.previewId,
      requestId: 'delete-search',
      expectedRevision: state.historyRevision,
    });
    await expect(
      f.rpc('history.search', { ...query, cursor: result.cursor }),
    ).rejects.toBeDefined();
    expect((await f.rpc('history.search', { query: '保留第一轮回答' })).items).toEqual([]);
    const nav = await f.rpc('task.history.navigation', f.ref);
    expect(nav.items).toHaveLength(2);
    expect(nav.items[0]!.answerPreview).toBe('');
  } finally {
    await f.dispose();
  }
});
it('语义缺席仍返回全文，取消查询不写入成功检查点', async () => {
  const f = await q1Fixture();
  try {
    const found = await f.rpc('history.search', { query: '实现', semantic: true });
    expect(found.items[0]!.ref).toEqual(f.ref);
    expect(found.semanticStatus).toBe('unconnected');
    await expect(
      f.rpc('history.search', { query: '实现', workspaceIds: ['absent'] }),
    ).rejects.toBeDefined();
  } finally {
    await f.dispose();
  }
});

it('导出准备只包含当前可见正文，版本变化不导出旧选区', async () => {
  const f = await q1Fixture();
  try {
    const history = await f.rpc('task.history.read', f.ref);
    const anchor = history.messages[1]!.anchor;
    const exported = await f.rpc('task.history.export-content', { ...f.ref, anchor });
    expect(exported.text).toBe('保留第一轮回答');
    expect(exported.onlineSharing).toBe('unconnected');
    await f.log.append([{ type: 'user.message', text: '新的内容' }]);
    await expect(f.rpc('task.history.export-content', { ...f.ref, anchor })).rejects.toMatchObject({
      data: { code: 'HISTORY_CONFLICT' },
    });
  } finally {
    await f.dispose();
  }
});
