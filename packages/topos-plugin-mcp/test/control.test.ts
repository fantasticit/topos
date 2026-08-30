import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { runMcpControl } from '@/control';

describe('MCP 插件控制面', () => {
  it('写入后秘密脱敏，直接启用拒绝且配置未改变', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-control-'));
    const process = createProcessContext({ home });
    const context = { process, adapters: {} };
    try {
      const saved = await runMcpControl(context, 'upsert', {
        server: {
          id: 'local',
          name: '本地工具',
          transport: 'stdio',
          command: 'node',
          toolApproval: 'ask',
        },
      });
      expect(saved).toMatchObject({ servers: [{ id: 'local', enabled: false }] });
      await expect(
        runMcpControl(context, 'set-enabled', { id: 'local', enabled: true }),
      ).rejects.toMatchObject({ code: 'MCP_TEST_REQUIRED', rpcCode: -32602 });
      expect(await runMcpControl(context, 'list', {})).toMatchObject({
        servers: [{ enabled: false }],
      });
      expect(await runMcpControl(context, 'remove', { id: 'local' })).toMatchObject({
        servers: [],
      });
    } finally {
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
