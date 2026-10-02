import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { mcpControl } from '@/control.js';
import { updateMcpConfig, upsertMcpServer } from '@/manage.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('MCP 插件控制面', () => {
  it('从插件自有配置读取脱敏服务清单', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-mcp-control-'));
    roots.push(home);
    const runtime = createProcessContext({ home });
    try {
      await updateMcpConfig(runtime.docs, (current) =>
        upsertMcpServer(current, {
          id: 'local',
          name: '本地工具',
          transport: 'stdio',
          command: 'node',
          env: { TOKEN: { operation: 'replace', value: { source: 'literal', value: 'secret' } } },
          toolApproval: 'ask',
        }),
      );

      const result = await mcpControl.handle({ home, runtime, userId: 'local' }, 'mcp.list', {});

      expect(JSON.stringify(result)).not.toContain('secret');
      expect(result).toMatchObject({
        servers: [{ id: 'local', env: { TOKEN: { configured: true } } }],
      });
    } finally {
      runtime.dispose();
    }
  });
});
