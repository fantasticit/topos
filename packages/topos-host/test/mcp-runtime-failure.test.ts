import { describe, expect, it } from 'vitest';

import {
  readSystemConfig,
  writeSystemConfig,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportRequest,
} from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const transport: ModelTransport = {
  id: 'mcp-setup-recovery',
  async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
    yield { type: 'message_start', messageId: 'm1' };
    yield { type: 'text_delta', text: '完成' };
    yield { type: 'stop', reason: 'end_turn' };
    yield {
      type: 'usage',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    };
  },
};

describe('MCP 运行准备失败', () => {
  it('畸形配置不占用运行预算、不把会话留在 running，修正后仍可提交', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('mcp-broken', 'w1');
        const current = await readSystemConfig(host.process.docs);
        await writeSystemConfig(host.process.docs, {
          ...current,
          extensions: { ...current.extensions, 'topos.mcp': { version: 99, servers: [] } },
        });

        await expect(host.submit('mcp-broken', '第一次', 'workspace-write')).rejects.toThrow();
        expect(host.runBudget.full).toBe(false);
        expect(host.sessions.require('mcp-broken').phase).toBe('idle');

        await writeSystemConfig(host.process.docs, {
          ...current,
          extensions: { ...current.extensions, 'topos.mcp': { version: 1, servers: [] } },
        });
        await expect(host.submit('mcp-broken', '第二次', 'workspace-write')).resolves.toBeDefined();
        await waitUntil(() => host.sessions.require('mcp-broken').phase === 'idle');
      },
      { transport },
    );
  });
});

async function waitUntil(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error('等待会话恢复 idle 超时。');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}
