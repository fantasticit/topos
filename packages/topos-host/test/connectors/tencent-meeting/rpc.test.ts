import { connector } from '@topos/connector-tencent-meeting';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi, afterEach } from 'vitest';
import { withHost } from '@/../test/support.js';
import { handleMcp } from '@/mcp-rpc.js';
import { handleCapability } from '@/capability-rpc.js';
import { readMcpConfig } from '@topos/plugin-mcp';
import { ensureMeeting } from '@topos/connector-tencent-meeting/install';
import { runMeeting } from '@topos/connector-tencent-meeting/process';
vi.mock('@topos/connector-tencent-meeting/install', () => ({
  ensureMeeting: vi.fn().mockResolvedValue('/tmp/tmeet'),
  installedMeeting: () => '/tmp/tmeet',
}));
vi.mock('@topos/connector-tencent-meeting/process', () => ({ runMeeting: vi.fn() }));
afterEach(() => vi.clearAllMocks());
it('宿主在账号和远端检测后持久启用连接，停用会取消下一次授权', async () => {
  vi.mocked(runMeeting).mockImplementation(async (args) =>
    args[0] === 'auth' && args[1] === 'status'
      ? 'Logged in\n  OpenId: user-1\n  RefreshToken: valid (expires later)\n'
      : '{"data":{}}',
  );
  await withHost(
    async (host) => {
      await handleMcp(host, 'mcp.connector-connect', { provider: 'tencent-meeting' });
      await vi.waitFor(async () =>
        expect(
          await handleMcp(host, 'mcp.connector-status', { provider: 'tencent-meeting' }),
        ).toMatchObject({
          phase: 'ready',
        }),
      );
      expect((await readMcpConfig(host.process.docs)).servers).toMatchObject([
        {
          id: 'managed-tencent-meeting',
          command: 'topos-managed:tencent-meeting',
          enabled: true,
          toolApproval: 'ask',
        },
      ]);
      let finish!: (value: string) => void;
      vi.mocked(ensureMeeting).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await handleMcp(host, 'mcp.connector-connect', { provider: 'tencent-meeting' });
      const cancelled = handleCapability(host, 'capability.set-enabled', {
        id: 'mcp',
        enabled: false,
      });
      finish('/tmp/tmeet');
      await cancelled;
      expect(
        await handleMcp(host, 'mcp.connector-status', { provider: 'tencent-meeting' }),
      ).toMatchObject({
        phase: 'cancelled',
      });
      await expect(
        handleMcp(host, 'mcp.connector-connect', { provider: 'tencent-meeting' }),
      ).rejects.toThrow();
    },
    { mcpConnectors: [connector] },
  );
});

it('重新授权提交后旧凭据清理失败，不删除已引用的新账号', async () => {
  vi.mocked(ensureMeeting).mockResolvedValue('/tmp/tmeet');
  vi.mocked(runMeeting).mockImplementation(async (args) =>
    args[1] === 'status'
      ? 'Logged in\n  OpenId: user-1\n  RefreshToken: valid (expires later)\n'
      : '{}',
  );
  await withHost(
    async (host) => {
      for (let round = 0; round < 2; round++) {
        if (round === 1) {
          vi.spyOn(
            connector as { cleanup: NonNullable<typeof connector.cleanup> },
            'cleanup',
          ).mockRejectedValueOnce(new Error('cleanup failed'));
        }
        await handleMcp(host, 'mcp.connector-connect', { provider: 'tencent-meeting' });
        await vi.waitFor(async () =>
          expect(
            await handleMcp(host, 'mcp.connector-status', { provider: 'tencent-meeting' }),
          ).toMatchObject({ phase: 'ready' }),
        );
      }
      const server = (await readMcpConfig(host.process.docs)).servers[0]!;
      expect(server.enabled).toBe(true);
      const profile = server.transport === 'stdio' ? server.env?.TOPOS_MEETING_PROFILE : undefined;
      if (profile?.source !== 'literal') {
        throw new Error('profile');
      }
      expect(
        (
          await stat(
            join(
              host.process.home,
              'users',
              host.userId,
              'integrations',
              'tmeet-accounts',
              profile.value,
            ),
          )
        ).isDirectory(),
      ).toBe(true);
    },
    { mcpConnectors: [connector] },
  );
});
