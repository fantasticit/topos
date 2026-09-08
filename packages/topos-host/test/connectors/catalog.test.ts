import { expect, it } from 'vitest';
import { handleMcp } from '@/mcp-rpc.js';
import { withHost } from '@/../test/support.js';

it('随包 Canva 提供方进入用户可见的连接器目录', async () => {
  await withHost(async (host) => {
    expect(await handleMcp(host, 'mcp.connectors', {})).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'canva',
          setup: expect.objectContaining({ kind: 'oauth' }),
        }),
      ]),
    );
  });
});
