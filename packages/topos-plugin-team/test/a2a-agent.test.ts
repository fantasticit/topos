import { describe, expect, it, vi } from 'vitest';

import { probeA2aAgent } from '@/node/a2a-agent.js';

describe('A2A Agent 探测', () => {
  it('读取 Agent Card 并选择 JSON-RPC 接口', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: 'Remote Reviewer',
            description: 'Reviews patches',
            supportedInterfaces: [{ url: 'https://127.0.0.1/a2a', protocolBinding: 'JSONRPC' }],
            capabilities: { streaming: false },
            skills: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    await expect(
      probeA2aAgent(fetcher, 'https://127.0.0.1/.well-known/agent-card.json', 'token'),
    ).resolves.toMatchObject({ name: 'Remote Reviewer', endpoint: 'https://127.0.0.1/a2a' });
    expect(fetcher).toHaveBeenCalledWith(
      'https://127.0.0.1/.well-known/agent-card.json',
      expect.objectContaining({ headers: { authorization: 'Bearer token' } }),
    );
  });
});
