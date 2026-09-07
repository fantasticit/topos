import { expect, it, vi } from 'vitest';
import { openManagedSession, closeManagedSessions } from '@/connectors/managed-session.js';
import type { McpClientSession } from '@topos/plugin-mcp';

it('停用连接会关闭全部对话中的客户端，不影响其他连接', async () => {
  const closes = [
    vi.fn().mockResolvedValue(undefined),
    vi.fn().mockResolvedValue(undefined),
    vi.fn().mockResolvedValue(undefined),
  ];
  const server = {
    id: 'one',
    name: 'one',
    enabled: true,
    toolApproval: 'ask' as const,
    transport: 'stdio' as const,
    command: 'managed',
  };
  const factory = (close: () => Promise<void>) => async (): Promise<McpClientSession> => ({
    instructions: undefined,
    protocolVersion: undefined,
    listTools: vi.fn(),
    callTool: vi.fn(),
    close,
  });
  await openManagedSession(
    '/tmp/topos-managed-test',
    server,
    { workspaceRoot: '/tmp' },
    factory(closes[0]!),
  );
  await openManagedSession(
    '/tmp/topos-managed-test',
    server,
    { workspaceRoot: '/tmp' },
    factory(closes[1]!),
  );
  const other = await openManagedSession(
    '/tmp/topos-managed-test',
    { ...server, id: 'two' },
    { workspaceRoot: '/tmp' },
    factory(closes[2]!),
  );
  await closeManagedSessions('/tmp/topos-managed-test', 'one');
  expect(closes[0]).toHaveBeenCalledOnce();
  expect(closes[1]).toHaveBeenCalledOnce();
  expect(closes[2]).not.toHaveBeenCalled();
  await other.close();
});
it('移除时取消尚未完成的登录，不留下迟到的客户端', async () => {
  const server = {
    id: 'pending',
    name: 'pending',
    enabled: true,
    toolApproval: 'ask' as const,
    transport: 'stdio' as const,
    command: 'managed',
  };
  const opening = openManagedSession(
    '/tmp/topos-managed-test',
    server,
    { workspaceRoot: '/tmp' },
    async (_server, options) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
          once: true,
        });
      }),
  );
  const failed = expect(opening).rejects.toThrow();
  await closeManagedSessions('/tmp/topos-managed-test', 'pending');
  await failed;
});
