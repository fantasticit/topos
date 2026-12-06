/**
 * 远程 MCP 的旧式 HTTP+SSE 传输：导入 `type: "sse"` 的配置得到一份可连接的 HTTP 服务器，
 * 连接走官方 SDK 的 SSE 客户端传输。对端是一个按旧规范手写的本机服务器：GET 打开事件流并
 * 先发 `endpoint` 事件，POST 消息收 202，应答从事件流推回。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { importMcpServers } from '@/import.js';
import { upsertMcpServer } from '@/manage.js';
import { createSdkMcpClient } from '@/sdk-client.js';
import type { McpServerConfig } from '@/types.js';

interface LegacyServer {
  readonly url: string;
  /** 每个请求带来的 Authorization 头（含事件流的 GET）。 */
  readonly authorizations: (string | undefined)[];
  close(): Promise<void>;
}

type Rpc = { id?: number; method: string; params?: Record<string, unknown> };

function answerOf(message: Rpc): unknown {
  if (message.method === 'initialize') {
    return {
      protocolVersion: message.params?.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'legacy-sse', version: '1.0.0' },
    };
  }
  if (message.method === 'tools/list') {
    return {
      tools: [
        {
          name: 'echo',
          inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
        },
      ],
    };
  }
  if (message.method === 'tools/call') {
    const args = message.params?.arguments as { text?: string } | undefined;
    return { content: [{ type: 'text', text: `echo:${args?.text ?? ''}` }] };
  }
  return {};
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function startLegacyServer(): Promise<LegacyServer> {
  const authorizations: (string | undefined)[] = [];
  let stream: ServerResponse | undefined;
  const server: Server = createServer((request, response) => {
    authorizations.push(request.headers.authorization);
    void (async () => {
      if (request.method === 'GET' && request.url === '/sse') {
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
        });
        response.write('event: endpoint\ndata: /messages?sessionId=s1\n\n');
        stream = response;
        return;
      }
      if (request.method === 'POST' && request.url?.startsWith('/messages') === true) {
        const message = JSON.parse(await readBody(request)) as Rpc;
        response.writeHead(202).end();
        if (message.id !== undefined) {
          const reply = { jsonrpc: '2.0', id: message.id, result: answerOf(message) };
          stream?.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
        }
        return;
      }
      response.writeHead(404).end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}/sse`,
    authorizations,
    close: () =>
      new Promise((resolve) => {
        stream?.end();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const servers: LegacyServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => one.close()));
});

function importedServer(url: string): McpServerConfig {
  const imported = importMcpServers(
    { version: 1, servers: [] },
    {
      mcpServers: {
        legacy: { type: 'sse', url, headers: { Authorization: 'Bearer token-1' } },
      },
    },
  );
  expect(imported.errors).toEqual([]);
  const [server] = imported.config.servers;
  if (server === undefined) {
    throw new Error('导入没有产生服务器');
  }
  return { ...server, enabled: true };
}

describe('远程 MCP 的 HTTP+SSE 传输', () => {
  it('导入 type: "sse" 得到带旧式传输标记的 HTTP 服务器', () => {
    const server = importedServer('https://localhost/sse');
    expect(server).toMatchObject({ transport: 'streamable-http', legacySse: true });
  });

  it('编辑这台服务器（草稿不带传输细分）后仍按 SSE 传输连接', () => {
    const server = importedServer('https://localhost/sse');
    const edited = upsertMcpServer(
      { version: 1, servers: [server] },
      {
        id: server.id,
        name: '改名',
        toolApproval: 'ask',
        transport: 'streamable-http',
        url: 'https://localhost/sse2',
      },
    );
    expect(edited.servers[0]).toMatchObject({ name: '改名', legacySse: true });
  });

  it('连接经 SSE 传输列出工具并调用，请求头随事件流与每条消息一起发出', async () => {
    const legacy = await startLegacyServer();
    servers.push(legacy);
    const session = await createSdkMcpClient(importedServer(legacy.url), {
      workspaceRoot: process.cwd(),
    });
    try {
      expect((await session.listTools()).map((tool) => tool.name)).toEqual(['echo']);
      const result = await session.callTool('echo', { text: 'hi' }, undefined);
      expect(result.content).toEqual([{ type: 'text', text: 'echo:hi' }]);
    } finally {
      await session.close();
    }
    expect(legacy.authorizations.length).toBeGreaterThan(1);
    expect(new Set(legacy.authorizations)).toEqual(new Set(['Bearer token-1']));
  });
});
