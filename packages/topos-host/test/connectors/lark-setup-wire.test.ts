import { withHost } from '@/../test/support.js';
import { handleMcp } from '@/mcp-rpc.js';
import { handleCapability } from '@/capability-rpc.js';
import { readMcpConfig, updateMcpConfig, upsertMcpServer } from '@topos/plugin-mcp';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runLark } from '@topos/connector-feishu/process';
import { ensureLark } from '@topos/connector-feishu/install';
import { larkIdentity, openLarkClient } from '@topos/connector-feishu/client';
import { connector } from '@topos/connector-feishu';
vi.mock('@topos/connector-feishu/process', () => ({ runLark: vi.fn() }));
vi.mock('@topos/connector-feishu/install', () => ({ ensureLark: vi.fn() }));
vi.mock('@topos/connector-feishu/client', async (original) => ({
  ...(await original<object>()),
  larkIdentity: vi.fn(),
  openLarkClient: vi.fn(),
}));
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'topos-lark-setup-'));
  vi.mocked(ensureLark).mockResolvedValue('/managed/lark-cli');
  vi.mocked(runLark).mockResolvedValue('{}');
  vi.mocked(larkIdentity).mockResolvedValue({
    id: 'app/user',
    name: '账号',
    scopes: ['drive:read'],
  });
  vi.mocked(openLarkClient).mockResolvedValue({
    instructions: undefined,
    protocolVersion: undefined,
    listTools: async () => [],
    callTool: vi.fn(),
    close: vi.fn(async () => undefined),
  });
});
afterEach(async () => {
  vi.resetAllMocks();
  await rm(root, { recursive: true, force: true });
});
it('已停用的实例再次停用也能阻止迟到授权启用', async () => {
  await withHost(
    async (host) => {
      await updateMcpConfig(host.process.docs, (config) =>
        upsertMcpServer(config, {
          id: 'managed-feishu-cli',
          name: '飞书',
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'topos-managed:feishu-cli',
        }),
      );
      let release!: () => void;
      vi.mocked(runLark).mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return '{}';
      });
      await handleMcp(host, 'mcp.connector-connect', { provider: 'feishu' });
      await vi.waitFor(() => expect(runLark).toHaveBeenCalled());
      await handleMcp(host, 'mcp.set-enabled', { id: 'managed-feishu-cli', enabled: false });
      release();
      await vi.waitFor(async () =>
        expect(await handleMcp(host, 'mcp.connector-status', { provider: 'feishu' })).toMatchObject(
          {
            phase: 'failed',
          },
        ),
      );
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    },
    { mcpConnectors: [connector] },
  );
});
it('关闭能力与正在登记的授权串行，随后仍可查询取消状态', async () => {
  await withHost(
    async (host) => {
      const original = host.process.docs.read.bind(host.process.docs);
      let release!: () => void;
      let entered = false;
      vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
        if (key === 'config.json' && !entered) {
          entered = true;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return original(key);
      });
      vi.mocked(runLark).mockImplementation(async (_args, options) => {
        await new Promise<void>((_resolve, reject) => {
          if (options.signal?.aborted) {
            reject(new Error('cancelled'));
          } else {
            options.signal?.addEventListener('abort', () => reject(new Error('cancelled')), {
              once: true,
            });
          }
        });
        return '{}';
      });
      const start = handleMcp(host, 'mcp.connector-connect', { provider: 'feishu' });
      await vi.waitFor(() => expect(entered).toBe(true));
      const disable = handleCapability(host, 'capability.set', { id: 'mcp', enabled: false });
      release();
      await start;
      await disable;
      expect(await handleMcp(host, 'mcp.connector-status', { provider: 'feishu' })).toMatchObject({
        phase: 'cancelled',
      });
      expect((await readMcpConfig(host.process.docs)).servers).toEqual([]);
      await expect(
        handleMcp(host, 'mcp.connector-connect', { provider: 'feishu' }),
      ).rejects.toThrow();
    },
    { mcpConnectors: [connector] },
  );
});
