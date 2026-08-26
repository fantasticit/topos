import { describe, expect, it } from 'vitest';

import { createMemoryStore } from '@topos/plugin-memory';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

describe('记忆经控制面查看与修改', () => {
  it('列出长期记忆，并把用户修订原位写回同一作用域', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const store = createMemoryStore({
        docs: host.process.docs,
        workspaceId: 'w1',
        userMemoryDir: host.process.layout.user(host.userId).memoryDir,
        workspaceMemoryDir: workspace.scope.paths.memory,
        now: () => 41,
        newId: () => 'memory-1',
      });
      await store.write({
        scope: 'user',
        text: '需要修订的偏好',
        tags: ['偏好'],
        source: 'model',
      });
      await store.write({
        scope: 'workspace',
        text: '当前工程统一使用 pnpm',
        tags: ['构建'],
        source: 'model',
      });

      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'memory.list',
        params: { scope: 'user', workspaceId: 'w1' },
      });
      expect('result' in listed ? listed.result : null).toEqual([
        {
          id: 'memory-1',
          scope: 'user',
          text: '需要修订的偏好',
          tags: ['偏好'],
          source: 'model',
          at: 41,
        },
      ]);
      const workspaceListed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'memory.list',
        params: { scope: 'workspace', workspaceId: 'w1' },
      });
      expect('result' in workspaceListed ? workspaceListed.result : null).toEqual([
        {
          id: 'memory-1',
          scope: 'workspace',
          text: '当前工程统一使用 pnpm',
          tags: ['构建'],
          source: 'model',
          at: 41,
        },
      ]);

      const updated = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'memory.update',
        params: {
          scope: 'user',
          workspaceId: 'w1',
          id: 'memory-1',
          text: '用户核对后的偏好',
          tags: ['偏好', '已核对'],
        },
      });
      const result = 'result' in updated ? updated.result : null;
      expect(result).toMatchObject({
        id: 'memory-1',
        scope: 'user',
        text: '用户核对后的偏好',
        tags: ['偏好', '已核对'],
        source: 'user',
      });
      expect((result as { at?: unknown } | null)?.at).toEqual(expect.any(Number));
      expect(await store.list('user')).toEqual([result]);
    });
  });
});
