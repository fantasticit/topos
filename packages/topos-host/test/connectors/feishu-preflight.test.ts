import { describe, expect, it, vi } from 'vitest';
import { verifyFeishuApplication } from '@/connectors/feishu-preflight.js';
import { managedConnectorDraft } from '@/connectors/managed-tools.js';
import { upsertMcpServer } from '@topos/plugin-mcp';

const server = upsertMcpServer(
  { version: 1, servers: [] },
  managedConnectorDraft('feishu', {
    appId: 'app',
    appSecret: 'private-secret',
  }),
).servers[0]!;
describe('飞书业务应用验证', () => {
  it('静态工具目录不能绕过实际凭据验证', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ code: 1 })));
    await expect(
      verifyFeishuApplication(server, { workspaceRoot: '/tmp' }, request),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
  it('有效的应用令牌只用于验证，不向上返回令牌', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ code: 0, tenant_access_token: 'token' })));
    expect(
      await verifyFeishuApplication(server, { workspaceRoot: '/tmp' }, request),
    ).toBeUndefined();
  });
  it('网络错误中的凭据不会进入用户错误', async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error('private-secret'));
    const error = await verifyFeishuApplication(server, { workspaceRoot: '/tmp' }, request).catch(
      (cause: unknown) => cause,
    );
    expect(String(error)).not.toContain('private-secret');
  });
});
