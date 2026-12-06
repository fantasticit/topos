import { createServer } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { embeddingProviderFor } from '@topos/core';

import { auxiliaryModelTransport } from '@/auxiliary-model-transport.js';
import { dispatchControl } from '@/control.js';
import { readModelDoc } from '@/model-doc.js';

import { TEST_PLUGIN_CATALOG } from './capability-fixture.js';
import { openWorkspace, withHost } from './support.js';

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error === undefined ? resolve() : reject(error))),
          ),
      ),
  );
});

function sse(): string {
  const chunks = [
    {
      id: 'chatcmpl-smoke',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'chat-model',
      choices: [{ index: 0, delta: { role: 'assistant', content: '好' }, finish_reason: null }],
    },
    {
      id: 'chatcmpl-smoke',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'chat-model',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    },
    {
      id: 'chatcmpl-smoke',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'chat-model',
      choices: [],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    },
  ];
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
}

async function rpc(host: Parameters<typeof dispatchControl>[0], method: string, params = {}) {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
}

async function waitForIdle(host: Parameters<typeof dispatchControl>[0], sessionId: string) {
  let started = false;
  let finish = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const listener = (envelope: unknown) => {
    const status = envelope as { type?: string; phase?: string };
    if (status.type !== 'status') {
      return;
    }
    if (status.phase === 'running') {
      started = true;
    } else if (started && status.phase === 'idle') {
      finish();
    }
  };
  host.onEnvelope(listener);
  host.attach(listener, sessionId, 0);
  await host.submit(sessionId, '你好', 'read-only');
  await settled;
}

describe('模型渠道真实接线冒烟', () => {
  it('本地 OpenAI 兼容服务完成目录、批量保存、对话与 Embedding', async () => {
    const bindingTarget = TEST_PLUGIN_CATALOG.flatMap((entry) =>
      (entry.manifest.capability.modelSlots ?? []).flatMap((slot) => {
        if (
          typeof slot !== 'object' ||
          slot === null ||
          Array.isArray(slot) ||
          typeof (slot as Readonly<Record<string, unknown>>).key !== 'string' ||
          !JSON.stringify(slot).includes('"purpose":"embedding"')
        ) {
          return [];
        }
        return [
          {
            pluginId: entry.manifest.id,
            slotKey: (slot as Readonly<Record<string, unknown>>).key as string,
          },
        ];
      }),
    )[0];
    if (bindingTarget === undefined) {
      throw new Error('测试目录缺少可绑定的 Embedding 模型槽。');
    }
    const paths: string[] = [];
    const authorizations: Array<string | undefined> = [];
    const server = createServer((request, response) => {
      paths.push(request.url ?? '');
      authorizations.push(request.headers.authorization);
      if (request.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'chat-model', object: 'model', created: 1, owned_by: 'smoke' },
              { id: 'embedding-model', object: 'model', created: 1, owned_by: 'smoke' },
            ],
          }),
        );
        return;
      }
      if (request.url === '/v1/chat/completions') {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(sse());
        return;
      }
      if (request.url === '/v1/embeddings') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            object: 'list',
            model: 'embedding-model',
            data: [{ object: 'embedding', index: 0, embedding: [0.25, 0.75] }],
            usage: { prompt_tokens: 1, total_tokens: 1 },
          }),
        );
        return;
      }
      response.writeHead(404).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('测试服务没有端口');
    }

    await withHost(async (host) => {
      const channel = await rpc(host, 'model.channel.upsert', {
        displayName: '本地冒烟',
        providerId: 'custom',
        protocol: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
        auth: 'bearer',
        apiKey: 'smoke-key',
      });
      const channelId = (channel as { result: { id: string } }).result.id;
      const catalog = await rpc(host, 'model.catalog.list', { channelId });
      expect(catalog).toMatchObject({
        result: { entries: [{ id: 'chat-model' }, { id: 'embedding-model' }] },
      });
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [
          {
            channelId,
            displayName: '对话',
            remoteModelId: 'chat-model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: {},
            fillUsage: ['cacheReadTokens', 'cacheWriteTokens'],
          },
          {
            channelId,
            displayName: '向量',
            remoteModelId: 'embedding-model',
            purpose: 'embedding',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { dimensions: 2 },
            fillUsage: [],
          },
        ],
        defaultProfileIndex: 0,
      });
      const ids = (created as { result: { ids: string[] } }).result.ids;
      await rpc(host, 'plugin.set-model', {
        pluginId: bindingTarget.pluginId,
        key: bindingTarget.slotKey,
        profileId: ids[1],
      });
      await openWorkspace(host);
      await host.createSession('s-smoke', 'w1');
      await waitForIdle(host, 's-smoke');

      const embedding = embeddingProviderFor(
        await readModelDoc(host.process.docs),
        bindingTarget.slotKey,
        auxiliaryModelTransport,
      );
      await expect(embedding?.embed(['向量文本'])).resolves.toEqual([[0.25, 0.75]]);
    });

    expect(paths).toEqual(['/v1/models', '/v1/chat/completions', '/v1/embeddings']);
    expect(authorizations).toEqual(['Bearer smoke-key', 'Bearer smoke-key', 'Bearer smoke-key']);
  });

  it('Anthropic Messages 渠道：目录与对话都走 Messages 形状，凭证只经 x-api-key', async () => {
    const seen: { path: string; key: unknown; bearer: unknown; version: unknown }[] = [];
    const events = [
      {
        type: 'message_start',
        message: { id: 'msg_1', usage: { input_tokens: 1, output_tokens: 0 } },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ];
    const server = createServer((request, response) => {
      seen.push({
        path: request.url ?? '',
        key: request.headers['x-api-key'],
        bearer: request.headers.authorization,
        version: request.headers['anthropic-version'],
      });
      if (request.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ data: [{ id: 'messages-model', display_name: '甲' }] }));
        return;
      }
      if (request.url === '/v1/messages') {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(
          events.map((one) => `event: ${one.type}\ndata: ${JSON.stringify(one)}\n\n`).join(''),
        );
        return;
      }
      response.writeHead(404).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('测试服务没有端口');
    }

    await withHost(async (host) => {
      const channel = await rpc(host, 'model.channel.upsert', {
        displayName: '消息形状',
        providerId: 'custom',
        protocol: 'anthropic-messages',
        baseUrl: `http://127.0.0.1:${String(address.port)}`,
        auth: 'bearer',
        apiKey: 'messages-key',
      });
      const channelId = (channel as { result: { id: string } }).result.id;
      const catalog = await rpc(host, 'model.catalog.list', { channelId });
      expect(catalog).toMatchObject({ result: { entries: [{ id: 'messages-model' }] } });
      await rpc(host, 'model.profile.create-many', {
        profiles: [
          {
            channelId,
            displayName: '对话',
            remoteModelId: 'messages-model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: {},
            fillUsage: ['cacheReadTokens', 'cacheWriteTokens'],
          },
        ],
        defaultProfileIndex: 0,
      });
      await openWorkspace(host);
      await host.createSession('s-messages', 'w1');
      await waitForIdle(host, 's-messages');
    });

    expect(seen.map((one) => one.path)).toEqual(['/v1/models', '/v1/messages']);
    expect(seen.every((one) => one.key === 'messages-key' && one.bearer === undefined)).toBe(true);
    expect(seen.every((one) => one.version === '2023-06-01')).toBe(true);
  });
});
