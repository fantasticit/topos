/**
 * **归档页那四条方法名，两端各写一遍。**
 *
 * 界面那侧写在 `archived-port.ts`，宿主这侧注册在 `control.ts`，中间没有共享常量。
 * 少了这个文件，把四个名字同时改成垃圾字符串，两个包的用例**一条都不会红**——
 * 实现在、用例在、接线错了没人响，正是仓库自己记着的 `orphanJobsOf` 那种事故形状。
 *
 * 因此这里验的不是业务，而是**这几个名字确实能从控制面走通**：JSON-RPC 打进去，
 * 拿到的必须是回执，不是 `METHOD_NOT_FOUND`。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

async function call(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  return (await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params })) as never;
}

describe('归档页的控制面方法', () => {
  it('四条都注册着，且回的是这一页要的形状', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      await call(host, 'session.archive', { sessionId: 's1' });

      const listed = await call(host, 'session.list-archived', { workspaceId: 'w1' });
      const purged = await call(host, 'session.purge-archived', { workspaceId: 'w1' });

      expect(listed.error).toBeUndefined();
      expect(listed.result).toMatchObject({ tasks: expect.any(Array), unreadable: [] });
      expect(purged.error).toBeUndefined();
      expect(purged.result).toMatchObject({ deleted: expect.any(Number), failed: 0 });
    });
  });

  it('恢复与永久删除也走得通，且各自要求点名工作区', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      await call(host, 'session.archive', { sessionId: 's1' });

      const restored = await call(host, 'session.unarchive', {
        sessionId: 's1',
        workspaceId: 'w1',
      });
      // 恢复之后它就不再是归档的了，永久删除因此必须拒绝——这条守卫挡的正是误删。
      const deleted = await call(host, 'session.delete-archived', {
        sessionId: 's1',
        workspaceId: 'w1',
      });

      expect(restored.error).toBeUndefined();
      expect(restored.result).toMatchObject({ sessionId: 's1' });
      expect(deleted.error?.message).toContain('已归档任务');
    });
  });
});
