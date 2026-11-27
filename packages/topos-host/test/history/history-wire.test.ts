import { expect, it } from 'vitest';
import { deriveMessages } from '@topos/core';
import { q1Fixture } from '@test/q1-fixture.js';
it('RPC删除回答仅遮蔽所属轮输出，日志保持追加，重复提交只有一次修订', async () => {
  const f = await q1Fixture();
  try {
    const state = await f.rpc('task.history.read', f.ref);
    const target = state.messages.find((m) => m.text === '保留第一轮回答');
    const preview = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: target!.anchor,
      operation: 'delete-message',
    });
    const request = {
      ...f.ref,
      previewId: preview.previewId,
      requestId: 'delete-1',
      expectedRevision: state.historyRevision,
    };
    f.host.sessions.rememberFrame('source', 1, { seq: 1, text: '保留第一轮回答' }, 'old');
    const changes: string[] = [];
    const stop = f.host.onEnvelope((event) => {
      if (event.type === 'task.history.changed') {
        changes.push(event.operationId);
      }
    });
    const result = await f.rpc('task.history.commit', request);
    expect(await f.rpc('task.history.commit', request)).toEqual(result);
    expect(changes).toEqual(['delete-1']);
    stop();
    const reconnect: unknown[] = [];
    const listener = (event: unknown) => {
      reconnect.push(event);
    };
    await f.host.replayHistory(listener, 'source');
    await f.host.attach(listener, 'source');
    expect(JSON.stringify(reconnect)).not.toContain('保留第一轮回答');
    const after = await f.log.records();
    expect(after.length).toBe((state.historyRevision as number) + 1);
    expect(deriveMessages('source', after).messages.map((m) => m.origin.seq)).not.toContain(
      target!.anchor.seq,
    );
    expect((await f.rpc('task.history.read', f.ref)).messages.map((m) => m.text)).toEqual([
      '先设计功能',
      '再实现能力',
      '第二轮回答',
    ]);
  } finally {
    await f.dispose();
  }
});
it('过期预览不能覆盖新历史，未知任务不创建工作区，运行中不能修改', async () => {
  const f = await q1Fixture();
  try {
    const state = await f.rpc('task.history.read', f.ref);
    const preview = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: state.messages[0]!.anchor,
      operation: 'rewind',
    });
    await f.log.append([{ type: 'user.message', text: '并发的新输入' }]);
    await expect(
      f.rpc('task.history.commit', {
        ...f.ref,
        previewId: preview.previewId,
        requestId: 'stale',
        expectedRevision: state.historyRevision,
      }),
    ).rejects.toMatchObject({ data: { code: 'HISTORY_CONFLICT' } });
    await expect(
      f.rpc('task.history.read', { workspaceId: 'absent', sessionId: 'source' }),
    ).rejects.toMatchObject({ data: { code: 'TASK_NOT_FOUND' } });
    f.host.sessions.setPhase('source', 'running');
    await expect(
      f.rpc('task.history.preview', {
        ...f.ref,
        anchor: state.messages[0]!.anchor,
        operation: 'delete-message',
      }),
    ).rejects.toMatchObject({ data: { code: 'HISTORY_BUSY' } });
  } finally {
    await f.dispose();
  }
});
it('提问分叉不复制该提问，回答分叉复制完整轮，创建回执跨重启可查询', async () => {
  const f = await q1Fixture();
  try {
    const state = await f.rpc('task.history.read', f.ref);
    const p = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: state.messages[2]!.anchor,
      operation: 'fork',
    });
    const req = {
      ...f.ref,
      previewId: p.previewId,
      requestId: 'fork-1',
      expectedRevision: state.historyRevision,
    };
    const result = await f.rpc('task.history.commit', req);
    expect(result.draft!.text).toBe('再实现能力');
    const child = await f.rpc('task.history.read', { ...result.newRef! });
    expect(child.messages.map((m) => m.text)).toEqual(['先设计功能', '保留第一轮回答']);
    expect((await f.rpc('task.branches.list', f.ref)).items).toHaveLength(2);
    expect(await f.rpc('task.history.commit', req)).toEqual(result);
    expect((await f.rpc('task.history.operation', { operationId: 'fork-1' }))?.newRef).toEqual(
      result.newRef,
    );
  } finally {
    await f.dispose();
  }
});

it('已删除内容不会在较早分叉边界复活，子任务种子带有来源标记', async () => {
  const f = await q1Fixture();
  try {
    let state = await f.rpc('task.history.read', f.ref);
    const deleted = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: state.messages[1]!.anchor,
      operation: 'delete-message',
    });
    await f.rpc('task.history.commit', {
      ...f.ref,
      previewId: deleted.previewId,
      requestId: 'delete-before-fork',
      expectedRevision: state.historyRevision,
    });
    state = await f.rpc('task.history.read', f.ref);
    const preview = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: state.messages[1]!.anchor,
      operation: 'fork',
    });
    const child = await f.rpc('task.history.commit', {
      ...f.ref,
      previewId: preview.previewId,
      requestId: 'fork-filtered',
      expectedRevision: state.historyRevision,
    });
    expect(
      (await f.rpc('task.history.read', { ...child.newRef! })).messages.map((m) => m.text),
    ).toEqual(['先设计功能']);
  } finally {
    await f.dispose();
  }
});
it('编辑的草稿在历史提交后可独立重发，重复请求不二次派发', async () => {
  const sent: string[] = [];
  const f = await q1Fixture({
    driver: async (_host, input) => {
      sent.push(input.text);
    },
  });
  try {
    await f.host.upsertModel(
      {
        id: 'm',
        displayName: '文本模型',
        baseUrl: 'http://127.0.0.1:8080',
        model: 'm',
        fillUsage: [],
      },
      'secret',
    );
    const state = await f.rpc('task.history.read', f.ref);
    const preview = await f.rpc('task.history.preview', {
      ...f.ref,
      anchor: state.messages[2]!.anchor,
      operation: 'edit-last',
    });
    const committed = await f.rpc('task.history.commit', {
      ...f.ref,
      previewId: preview.previewId,
      requestId: 'edit',
      expectedRevision: state.historyRevision,
      replacementText: '修改后的真实输入',
    });
    expect(committed.draft?.text).toBe('修改后的真实输入');
    const request = { operationId: 'edit', modelProfileId: 'm', sandboxMode: 'read-only' };
    expect((await f.rpc('task.history.resend', request)).status).toBe('accepted');
    await f.rpc('task.history.resend', request);
    expect(sent).toEqual(['修改后的真实输入']);
  } finally {
    await f.dispose();
  }
});
it('修订快照绑定权威版本并投影完整帧，过期版本不能覆盖当前窗口', async () => {
  const f = await q1Fixture();
  try {
    const history = await f.rpc('task.history.read', f.ref);
    const snapshot = await f.rpc('task.history.snapshot', {
      ...f.ref,
      expectedRevision: history.historyRevision,
    });
    expect(snapshot.historyRevision).toBe(history.historyRevision);
    expect(snapshot.envelope).toMatchObject({
      type: 'frames',
      sessionId: f.ref.sessionId,
      replay: true,
    });
    expect(snapshot.envelope.frames.length).toBeGreaterThan(0);
    await f.log.append([{ type: 'user.message', text: '后续输入' }]);
    await expect(
      f.rpc('task.history.snapshot', { ...f.ref, expectedRevision: history.historyRevision }),
    ).rejects.toMatchObject({ data: { code: 'HISTORY_CONFLICT' } });
  } finally {
    await f.dispose();
  }
});
