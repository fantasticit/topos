import { expect, it, vi, afterEach } from 'vitest';
import { withHost } from '@/../test/support.js';
import { handleMcp } from '@/mcp-rpc.js';
import { handleCapability } from '@/capability-rpc.js';
import { readMcpConfig } from '@topos/plugin-mcp';
import { ensureMeeting } from '@/connectors/tencent-meeting/install.js';
import { runMeeting } from '@/connectors/tencent-meeting/process.js';
vi.mock('@/connectors/tencent-meeting/install.js', () => ({
  ensureMeeting: vi.fn().mockResolvedValue('/tmp/tmeet'),
  installedMeeting: () => '/tmp/tmeet',
}));
vi.mock('@/connectors/tencent-meeting/process.js', () => ({ runMeeting: vi.fn() }));
afterEach(() => vi.clearAllMocks());
it('宿主在账号和远端检测后持久启用连接，停用会取消下一次授权', async () => {
  vi.mocked(runMeeting).mockImplementation(async (args) =>
    args[0] === 'auth' && args[1] === 'status'
      ? 'Logged in\n  OpenId: user-1\n  RefreshToken: valid (expires later)\n'
      : '{"data":{}}',
  );
  await withHost(async (host) => {
    await handleMcp(host, 'mcp.tencent-meeting-connect', {});
    await vi.waitFor(async () =>
      expect(await handleMcp(host, 'mcp.tencent-meeting-status', {})).toMatchObject({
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
    await handleMcp(host, 'mcp.tencent-meeting-connect', {});
    const cancelled = handleCapability(host, 'capability.set-enabled', {
      id: 'mcp',
      enabled: false,
    });
    finish('/tmp/tmeet');
    await cancelled;
    expect(await handleMcp(host, 'mcp.tencent-meeting-status', {})).toMatchObject({
      phase: 'cancelled',
    });
    await expect(handleMcp(host, 'mcp.tencent-meeting-connect', {})).rejects.toThrow();
  });
});
