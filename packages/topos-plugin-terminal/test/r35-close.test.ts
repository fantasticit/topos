import { expect, it, vi } from 'vitest';
import { scopedDocuments } from '@topos/plugin-node-api';
import { createTerminalControl } from '@/control.js';
import { r35ControlFixture } from '@/../test/r35-control-fixture.js';

it.each(['live', 'restarted'])('%s 并发及重复关闭幂等，重建控制器也不恢复', async (kind) => {
  const f = await r35ControlFixture();
  try {
    const control = kind === 'live' ? f.first : f.restarted;
    const params = { workspaceId: 'w', sessionId: 'a', ...f.opened };
    await Promise.all(
      Array.from({ length: 4 }, () => control.handle(f.context, 'terminal.close', params)),
    );
    await control.handle(f.context, 'terminal.close', params);
    await createTerminalControl().handle(f.context, 'terminal.close', params);
    expect(await createTerminalControl().handle(f.context, 'terminal.list', {})).toEqual([]);
    const stored = await scopedDocuments<{ closed: boolean }>(f.context, 'terminal-sessions').read(
      f.opened.id,
    );
    expect(stored?.value.closed).toBe(true);
  } finally {
    await f.dispose();
  }
});

it.each(['live', 'restarted'])('%s 拒绝跨用户、任务、代次和不存在的实例', async (kind) => {
  const f = await r35ControlFixture();
  try {
    const control = kind === 'live' ? f.first : f.restarted;
    const params = { workspaceId: 'w', sessionId: 'a', ...f.opened };
    for (const override of [{ workspaceId: 'other' }, { sessionId: 'other' }, { id: 'missing' }]) {
      await expect(
        control.handle(f.context, 'terminal.close', { ...params, ...override }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    await expect(
      control.handle({ ...f.context, userId: 'other' }, 'terminal.close', params),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      control.handle(f.context, 'terminal.close', { ...params, generation: 'old' }),
    ).rejects.toMatchObject({ code: 'STALE_GENERATION' });
    const listed = (await control.handle(f.context, 'terminal.list', {})) as { id: string }[];
    expect(listed.map((one) => one.id)).toContain(f.opened.id);
  } finally {
    await f.dispose();
  }
});

it.each(['live', 'restarted'])('%s 任务删除或用户授权撤销时拒绝关闭请求', async (kind) => {
  const f = await r35ControlFixture();
  try {
    const control = kind === 'live' ? f.first : f.restarted;
    const params = { workspaceId: 'w', sessionId: 'a', ...f.opened };
    await expect(
      control.handle(
        { ...f.context, sessions: { ...f.context.sessions!, exists: async () => false } },
        'terminal.close',
        params,
      ),
    ).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    const revoked = Object.assign(new Error('访问已撤销'), { code: 'ACCESS_DENIED' });
    await expect(
      control.handle(
        {
          ...f.context,
          userScope: {
            assertActive: () => {
              throw revoked;
            },
          } as never,
        },
        'terminal.close',
        params,
      ),
    ).rejects.toBe(revoked);
  } finally {
    await f.dispose();
  }
});

it('恢复后复用请求标识不混淆任务，关闭隔离且不吞存储错误', async () => {
  const f = await r35ControlFixture();
  try {
    const other = (await f.restarted.handle(f.context, 'terminal.open', {
      workspaceId: 'w',
      sessionId: 'b',
      requestId: 'request-a',
      columns: 80,
      rows: 24,
    })) as { id: string };
    expect(await f.restarted.handle(f.context, 'terminal.list', {})).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: f.opened.id, sessionId: 'a', state: 'interrupted' }),
        expect.objectContaining({ id: other.id, sessionId: 'b', state: 'running' }),
      ]),
    );
    const params = { workspaceId: 'w', sessionId: 'a', ...f.opened };
    const failed = new Error('存储不可用');
    const spy = vi.spyOn(f.context.runtime!.docs, 'write').mockRejectedValueOnce(failed);
    await expect(f.restarted.handle(f.context, 'terminal.close', params)).rejects.toBe(failed);
    spy.mockRestore();
    await f.restarted.handle(f.context, 'terminal.close', params);
    const listed = (await f.restarted.handle(f.context, 'terminal.list', {})) as { id: string }[];
    expect(listed.map((one) => one.id)).toEqual([other.id]);
  } finally {
    await f.dispose();
  }
});
