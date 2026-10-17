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
      await updateMcpConfig(
        runtime.docs,
        (current) =>
          upsertMcpServer(current, {
            id: 'local',
            name: '本地工具',
            transport: 'stdio',
            command: 'node',
            env: { TOKEN: { operation: 'replace', value: { source: 'literal', value: 'secret' } } },
            toolApproval: 'ask',
          }),
        'local',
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

  it('连接测试服从宿主注入的通用能力启停端口', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-mcp-control-'));
    roots.push(home);
    const runtime = createProcessContext({ home });
    try {
      await updateMcpConfig(
        runtime.docs,
        (current) =>
          upsertMcpServer(current, {
            id: 'local',
            name: '本地工具',
            transport: 'stdio',
            command: 'node',
            toolApproval: 'ask',
          }),
        'local',
      );

      await expect(
        mcpControl.handle(
          {
            home,
            runtime,
            userId: 'local',
            workspaceId: 'workspace',
            workspace: { rootOf: async () => home } as never,
            capabilities: { isEnabled: async () => false },
          },
          'mcp.test',
          { id: 'local' },
        ),
      ).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
    } finally {
      runtime.dispose();
    }
  });

  it('连接器目录从插件扩展槽读取，平台不持有提供方注册表', async () => {
    const result = await mcpControl.handle(
      {
        home: '/tmp/topos-mcp-control',
        extensionSlots: {
          consumers: () => [
            {
              owner: { id: '@topos/fixture', version: '1.0.0', generation: 1 },
              value: () => ({
                definition: {
                  id: 'fixture',
                  name: 'Fixture',
                  description: 'Fixture connector',
                  serverIds: ['fixture'],
                  setup: {
                    kind: 'credentials',
                    introduction: '输入连接信息。',
                    fields: [{ key: 'token', label: '令牌' }],
                  },
                },
                commands: ['topos-managed:fixture'],
                createDraft: () => ({
                  id: 'fixture',
                  name: 'Fixture',
                  transport: 'stdio',
                  command: 'topos-managed:fixture',
                  toolApproval: 'ask',
                }),
              }),
              release() {},
            },
          ],
        },
      },
      'mcp.connectors',
      {},
    );

    expect(result).toEqual([
      expect.objectContaining({ id: 'fixture', name: 'Fixture', serverIds: ['fixture'] }),
    ]);
  });
});
