import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from 'node:http';

import { Server as McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_MCP_TRANSPORT_RESPONSE_BYTES,
  boundedMcpFetch,
  boundedMcpResponse,
  createSdkMcpClient,
} from '@/sdk-client.js';
import type { McpHttpServerConfig } from '@/types.js';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('官方 SDK Streamable HTTP 客户端', () => {
  it('使用 2026 无状态协议，完整遍历分页并支持并发调用', async () => {
    const authorization: Array<string | null> = [];
    const endpoint = await startServer((headers) => {
      authorization.push(headers.get('authorization'));
      const server = new McpServer(
        { name: 'topos-http-test', version: '1.0.0' },
        {
          capabilities: { tools: {} },
          supportedProtocolVersions: ['2026-07-28'],
        },
      );
      server.setRequestHandler('tools/list', async (request) =>
        request.params?.cursor === 'page-2'
          ? { tools: [tool('second')] }
          : { tools: [tool('first')], nextCursor: 'page-2' },
      );
      server.setRequestHandler('tools/call', async (request) => ({
        content: [{ type: 'text', text: String(request.params.arguments?.value ?? '') }],
      }));
      return server;
    });
    const client = await createSdkMcpClient(config(endpoint), { workspaceRoot: process.cwd() });
    try {
      const tools = await client.listTools();
      const results = await Promise.all(
        ['a', 'b', 'c'].map((value) => client.callTool('first', { value }, undefined)),
      );

      expect(client.protocolVersion).toBe('2026-07-28');
      expect(tools.map((item) => item.name)).toEqual(['first', 'second']);
      expect(results.map(textOf)).toEqual(['a', 'b', 'c']);
      expect(authorization.length).toBeGreaterThan(0);
      expect(authorization.every((value) => value === 'Bearer token')).toBe(true);
    } finally {
      await client.close();
    }
  });

  it('服务把版本探测误报为 500 时回退到兼容协议初始化', async () => {
    let probeCount = 0;
    const endpoint = await startServer(
      () => {
        const server = new McpServer(
          { name: 'topos-legacy-http-test', version: '1.0.0' },
          {
            capabilities: { tools: {} },
            supportedProtocolVersions: ['2025-06-18'],
          },
        );
        server.setRequestHandler('tools/list', async () => ({ tools: [tool('legacy-search')] }));
        return server;
      },
      (body) => {
        const request = JSON.parse(body.toString('utf8')) as { readonly method?: string };
        if (request.method !== 'server/discover') {
          return undefined;
        }
        probeCount += 1;
        return new Response('unsupported probe', { status: 500 });
      },
    );

    const client = await createSdkMcpClient(config(endpoint), { workspaceRoot: process.cwd() });
    try {
      expect(client.protocolVersion).toBe('2025-06-18');
      expect((await client.listTools()).map((item) => item.name)).toEqual(['legacy-search']);
      expect(probeCount).toBe(1);
    } finally {
      await client.close();
    }
  });

  it('拒绝非本机明文 HTTP、非 HTTP 协议和带凭据的跨源重定向', async () => {
    await expect(
      createSdkMcpClient(config('http://192.0.2.1/mcp'), { workspaceRoot: process.cwd() }),
    ).rejects.toThrow('非本机明文 HTTP');
    await expect(
      createSdkMcpClient(config('ftp://127.0.0.1/mcp'), { workspaceRoot: process.cwd() }),
    ).rejects.toThrow('只支持 http 或 https');

    const endpoint = await startRedirectServer();
    await expect(
      createSdkMcpClient(config(endpoint), { workspaceRoot: process.cwd() }),
    ).rejects.toThrow('拒绝跨源重定向');
  });

  it('在解析前拒绝声明或实际超过上限的 HTTP 响应', async () => {
    expect(() =>
      boundedMcpResponse(
        new Response('small', {
          headers: { 'content-length': String(MAX_MCP_TRANSPORT_RESPONSE_BYTES + 1) },
        }),
      ),
    ).toThrow('响应超过大小限制');

    const oversized = boundedMcpResponse(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(MAX_MCP_TRANSPORT_RESPONSE_BYTES));
            controller.enqueue(new Uint8Array(1));
            controller.close();
          },
        }),
      ),
    );
    await expect(oversized.arrayBuffer()).rejects.toThrow('响应超过大小限制');
  });

  it('带凭据的同源重定向可重放流式请求体', async () => {
    const bodies: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        bodies.push(await new Response(init?.body).text());
        return bodies.length === 1
          ? new Response(null, { status: 307, headers: { location: '/next' } })
          : new Response('ok');
      }),
    );
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('payload'));
        controller.close();
      },
    });

    const response = await boundedMcpFetch('https://localhost', true)('https://localhost/start', {
      method: 'POST',
      body,
    });

    expect(await response.text()).toBe('ok');
    expect(bodies).toEqual(['payload', 'payload']);
  });
});

function tool(name: string) {
  return {
    name,
    description: `${name} tool`,
    inputSchema: {
      type: 'object' as const,
      properties: { value: { type: 'string' } },
    },
  };
}

function config(url: string): McpHttpServerConfig {
  return {
    id: 'http',
    name: 'HTTP 测试服务器',
    enabled: true,
    toolApproval: 'ask',
    transport: 'streamable-http',
    url,
    bearer: { source: 'literal', value: 'token' },
    connectTimeoutMs: 5_000,
    callTimeoutMs: 2_000,
  };
}

async function startServer(
  factory: (headers: Headers) => McpServer,
  intercept?: ((body: Buffer) => Response | undefined) | undefined,
): Promise<string> {
  const handler = createMcpHandler(
    ({ requestInfo }) => factory(requestInfo?.headers ?? new Headers()),
    { responseMode: 'json' },
  );
  const server = createServer(async (request, response) => {
    try {
      const body = await readBody(request);
      const intercepted = intercept?.(body);
      const webResponse =
        intercepted ??
        (await handler.fetch(
          new Request(`http://${request.headers.host}${request.url ?? '/'}`, {
            method: request.method ?? 'POST',
            headers: headersOf(request.headers),
            ...(body.byteLength === 0 ? {} : { body: body as unknown as BodyInit }),
          }),
        ));
      response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers.entries()));
      response.end(Buffer.from(await webResponse.arrayBuffer()));
    } catch (error) {
      response.writeHead(500);
      response.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  closers.push(async () => {
    await handler.close();
    await closeServer(server);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('测试 HTTP 服务器未返回 TCP 地址。');
  }
  return `http://127.0.0.1:${address.port}/mcp`;
}

async function startRedirectServer(): Promise<string> {
  const server = createServer((_request, response) => {
    const address = server.address();
    if (address === null || typeof address === 'string') {
      response.writeHead(500);
      response.end();
      return;
    }
    response.writeHead(307, { location: `http://localhost:${address.port}/mcp` });
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  closers.push(() => closeServer(server));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('重定向测试服务器未返回 TCP 地址。');
  }
  return `http://127.0.0.1:${address.port}/mcp`;
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function headersOf(headers: IncomingHttpHeaders): Headers {
  const result = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) {
      result.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
  }
  return result;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

function textOf(
  result: Awaited<ReturnType<Awaited<ReturnType<typeof createSdkMcpClient>>['callTool']>>,
) {
  return result.content
    .filter(
      (block): block is Extract<(typeof result.content)[number], { type: 'text' }> =>
        block.type === 'text',
    )
    .map((block) => block.text)
    .join('\n');
}
