import { describe, expect, it } from 'vitest';
import type { TransportRequest } from '@topos/core';

import { createLocalModelTransport } from '@/local-model-transport.js';

const request = {
  model: 'sonnet',
  messages: [
    { role: 'user', content: [{ kind: 'text', text: '记住青色。' }] },
    { role: 'assistant', content: [{ kind: 'text', text: '已记住。' }] },
    { role: 'user', content: [{ kind: 'text', text: '是什么颜色？' }] },
  ],
  stream: true,
} as unknown as TransportRequest;

describe('本机模型传输', () => {
  it('向 Claude Code 传递所选模型与前文，并且只投递一次文本增量', async () => {
    const transport = createLocalModelTransport('claude-code', async function* (args, input) {
      expect(args).toEqual(
        expect.arrayContaining(['--model', 'sonnet', '--bare', '--strict-mcp-config']),
      );
      expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2)).toEqual([
        '--tools',
        '',
      ]);
      const message = JSON.parse(input) as { message: { content: string } };
      expect(JSON.parse(message.message.content)).toEqual([
        { role: 'user', text: '记住青色。' },
        { role: 'assistant', text: '已记住。' },
        { role: 'user', text: '是什么颜色？' },
      ]);
      yield {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '青色' } },
      };
      yield {
        type: 'result',
        subtype: 'success',
        result: '青色',
        usage: { input_tokens: 7, output_tokens: 2 },
      };
    });
    const chunks = [];
    for await (const chunk of transport.stream!(request, { attempt: 1 })) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual([
      { type: 'text_delta', text: '青色' },
      {
        type: 'usage',
        usage: { inputTokens: 7, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      },
      { type: 'stop', reason: 'end_turn' },
    ]);
  });
});

it('启动 Codex 前覆盖已配置的 MCP，并在空环境中使用指定模型', async () => {
  const transport = createLocalModelTransport(
    'codex',
    async function* (_args, _input, _signal, followup) {
      expect(followup?.({ id: 2, result: { account: {} } })).toContain('config/read');
      const start = JSON.parse(
        followup?.({
          id: 5,
          result: { config: { mcp_servers: { service: { enabled: true } } } },
        }) ?? '',
      );
      expect(start).toMatchObject({
        method: 'thread/start',
        params: {
          model: 'gpt-6.1-sol',
          approvalPolicy: 'never',
          environments: [],
          config: { 'mcp_servers.service.enabled': false },
        },
      });
      yield { method: 'item/agentMessage/delta', params: { delta: '青色' } };
      yield {
        method: 'thread/tokenUsage/updated',
        params: {
          tokenUsage: { total: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 3 } },
        },
      };
      yield { method: 'turn/completed', params: { turn: { status: 'completed' } } };
    },
  );
  const chunks = [];
  for await (const chunk of transport.stream!(
    { ...request, model: 'gpt-6.1-sol' },
    { attempt: 1 },
  )) {
    chunks.push(chunk);
  }
  expect(chunks).toContainEqual({
    type: 'usage',
    usage: { inputTokens: 7, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 },
  });
});
