import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { MESSAGE_TOOLS, type MessageToolHandler, type MessageBridge } from '../message-tools.js';
import { record } from '../providers/shared.js';

const VERSIONS = ['2025-03-26', '2025-06-18', '2025-11-25'];

/** 每轮一份环回能力地址；不接受模型声明的身份或跨会话定位符。 */
export async function openMessageBridge(handler: MessageToolHandler): Promise<MessageBridge> {
  const token = randomBytes(32).toString('hex');
  let closed = false;
  const server = createServer((request, response) => {
    void respond(request, response, closed ? undefined : token, handler).catch(() => {
      if (!response.headersSent) {
        response.writeHead(400);
      }
      response.end();
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('无法建立消息桥接。');
  }
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    async close() {
      if (closed) {
        return;
      }
      closed = true;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

function authorized(request: IncomingMessage, token: string | undefined): boolean {
  const bearer = request.headers.authorization;
  if (!token || typeof bearer !== 'string') {
    return false;
  }
  const expected = Buffer.from(`Bearer ${token}`);
  const incoming = Buffer.from(bearer);
  return incoming.length === expected.length && timingSafeEqual(incoming, expected);
}

async function respond(
  request: IncomingMessage,
  response: ServerResponse,
  token: string | undefined,
  handler: MessageToolHandler,
): Promise<void> {
  if (!authorized(request, token)) {
    response.writeHead(401).end();
    return;
  }
  // CLI 不需要浏览器 Origin，拒绝所有带 Origin 的请求避免跨站调用。
  if (request.headers.origin !== undefined) {
    response.writeHead(403).end();
    return;
  }
  if (request.url !== '/mcp') {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== 'POST') {
    response.writeHead(405).end();
    return;
  }
  const version = request.headers['mcp-protocol-version'];
  if (version !== undefined && !VERSIONS.includes(String(version))) {
    response.writeHead(400).end();
    return;
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const part = Buffer.from(chunk as Uint8Array);
    bytes += part.byteLength;
    if (bytes > 128 * 1024) {
      response.writeHead(413).end();
      return;
    }
    chunks.push(part);
  }
  const body = record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    response.writeHead(400).end();
    return;
  }
  if (body.id === undefined) {
    response.writeHead(202).end();
    return;
  }
  const result = await dispatch(body.method, record(body.params), handler);
  response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...result }));
}

async function dispatch(
  method: string,
  params: Record<string, unknown>,
  handler: MessageToolHandler,
) {
  if (method === 'initialize') {
    return {
      result: {
        protocolVersion: VERSIONS.includes(String(params.protocolVersion))
          ? params.protocolVersion
          : '2025-06-18',
        serverInfo: { name: 'topos-conversation', version: '1.0.0' },
        capabilities: { tools: {} },
      },
    };
  }
  if (method === 'ping') {
    return { result: {} };
  }
  if (method === 'tools/list') {
    return { result: { tools: MESSAGE_TOOLS } };
  }
  if (method !== 'tools/call') {
    return { error: { code: -32601, message: '不支持的方法。' } };
  }
  try {
    const name = String(params.name);
    const tool = MESSAGE_TOOLS.find((entry) => entry.name === name);
    const args = record(params.arguments);
    if (!tool || Object.keys(args).some((key) => !(key in tool.inputSchema.properties))) {
      throw new Error('工具或参数无效。');
    }
    const value = await handler(name, args);
    return { result: { content: [{ type: 'text', text: JSON.stringify(value) ?? 'null' }] } };
  } catch (error) {
    return {
      result: {
        isError: true,
        content: [
          { type: 'text', text: error instanceof Error ? error.message : '消息操作失败。' },
        ],
      },
    };
  }
}
