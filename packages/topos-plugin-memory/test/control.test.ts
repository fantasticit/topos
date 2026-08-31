import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { runMemoryControl } from '@/node/control';

describe('记忆插件控制面', () => {
  it('用户级记忆不依赖选中工作区，设置写入只更新插件命名空间', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-control-'));
    const process = createProcessContext({ home });
    const writes: unknown[] = [];
    const context = {
      process,
      adapters: {
        host: {
          userId: 'local',
          configuration: async (namespace: string) =>
            namespace === 'desktop' ? { memoryProposals: true } : undefined,
          updateConfiguration: async (namespace: string, patch: unknown) => {
            writes.push([namespace, patch]);
          },
        },
      },
    };
    try {
      await runMemoryControl(context, 'create', { scope: 'user', text: '项目使用严格类型校验。' });
      await expect(runMemoryControl(context, 'list', { scope: 'workspace' })).rejects.toMatchObject(
        { code: 'NO_WORKSPACE', rpcCode: -32000 },
      );
      expect(await runMemoryControl(context, 'list', { scope: 'user' })).toHaveLength(1);
      expect(await runMemoryControl(context, 'proposal-settings', {})).toEqual({
        memoryProposals: true,
      });
      await runMemoryControl(context, 'set-proposal-settings', { enabled: false });
      expect(writes).toEqual([['topos.memory', { memoryProposals: false }]]);
    } finally {
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
