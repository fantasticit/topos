import { connectorPort } from '@/features/connectors/data/connector-commands.js';
import { expect, it, vi } from 'vitest';

it('授权凭据仅通过宿主 RPC 提交，返回目录缺字段时拒绝', async () => {
  const call = vi
    .fn()
    .mockResolvedValue({ id: 'a1', status: 'waiting', provider: 'weixin', expiresAt: 42 });
  const port = connectorPort({ call });
  await port.begin('wecom', { botId: 'b1', secret: 'secret' });
  expect(call).toHaveBeenCalledWith('connector.auth.begin', {
    provider: 'wecom',
    credential: { botId: 'b1', secret: 'secret' },
  });
  call.mockResolvedValue({});
  await expect(port.load()).rejects.toThrow();
});
