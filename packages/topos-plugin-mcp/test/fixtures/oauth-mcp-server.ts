/**
 * 本机的「授权服务器 + 受保护的 MCP 服务器」二合一夹具：按 MCP 授权规范发布资源与授权服务器
 * 元数据，支持动态注册、授权码 + PKCE（S256）与刷新令牌；MCP 端点走旧式 HTTP+SSE，带不在
 * 有效集合里的令牌一律 401 并在 `WWW-Authenticate` 里指向资源元数据。
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Rpc = { id?: number; method: string; params?: Record<string, unknown> };

export interface OAuthMcpServer {
  readonly base: string;
  readonly url: string;
  /** MCP 端点收到的 Authorization 头（含事件流的 GET）。 */
  readonly authorizations: (string | undefined)[];
  /** 令牌端点收到的 grant_type，按顺序。 */
  readonly grants: string[];
  readonly registrations: number;
  /** 当前被资源端接受的访问令牌。 */
  readonly validTokens: Set<string>;
  refreshFails: boolean;
  /** 授权端点直接回「拒绝」。 */
  deny: boolean;
  close(): Promise<void>;
}

function answerOf(message: Rpc): unknown {
  if (message.method === 'initialize') {
    return {
      protocolVersion: message.params?.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'oauth-fixture', version: '1.0.0' },
    };
  }
  if (message.method === 'tools/list') {
    return { tools: [{ name: 'echo', inputSchema: { type: 'object', properties: {} } }] };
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

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

export async function startOAuthMcpServer(): Promise<OAuthMcpServer> {
  let base = '';
  let stream: ServerResponse | undefined;
  let challenge = '';
  let issued = 0;
  const state = {
    authorizations: [] as (string | undefined)[],
    grants: [] as string[],
    registrations: 0,
    validTokens: new Set<string>(),
    refreshTokens: new Set<string>(),
  };
  const fixture = {
    refreshFails: false,
    deny: false,
  };
  const unauthorized = (response: ServerResponse) => {
    response.writeHead(401, {
      'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/sse"`,
    });
    response.end();
  };
  const issue = (response: ServerResponse) => {
    issued += 1;
    const access = `access-${String(issued)}`;
    const refresh = `refresh-${String(issued)}`;
    state.validTokens.add(access);
    state.refreshTokens.add(refresh);
    json(response, 200, {
      access_token: access,
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: 3600,
    });
  };
  const token = async (request: IncomingMessage, response: ServerResponse) => {
    const form = new URLSearchParams(await readBody(request));
    const grant = form.get('grant_type') ?? '';
    state.grants.push(grant);
    if (grant === 'authorization_code') {
      const verifier = form.get('code_verifier') ?? '';
      const hashed = createHash('sha256').update(verifier).digest('base64url');
      if (form.get('code') !== 'code-1' || hashed !== challenge) {
        json(response, 400, { error: 'invalid_grant' });
        return;
      }
      issue(response);
      return;
    }
    const refresh = form.get('refresh_token') ?? '';
    if (fixture.refreshFails || !state.refreshTokens.has(refresh)) {
      json(response, 400, { error: 'invalid_grant' });
      return;
    }
    state.refreshTokens.delete(refresh);
    issue(response);
  };
  const authorize = (url: URL, response: ServerResponse) => {
    challenge = url.searchParams.get('code_challenge') ?? '';
    const target = new URL(url.searchParams.get('redirect_uri') ?? '');
    target.searchParams.set('state', url.searchParams.get('state') ?? '');
    if (fixture.deny) {
      target.searchParams.set('error', 'access_denied');
      target.searchParams.set('error_description', 'user denied');
    } else {
      target.searchParams.set('code', 'code-1');
    }
    response.writeHead(302, { location: target.href }).end();
  };
  const mcp = async (request: IncomingMessage, response: ServerResponse) => {
    state.authorizations.push(request.headers.authorization);
    const bearer = request.headers.authorization?.replace(/^Bearer /u, '');
    if (bearer === undefined || !state.validTokens.has(bearer)) {
      unauthorized(response);
      return;
    }
    if (request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      response.write('event: endpoint\ndata: /messages?sessionId=s1\n\n');
      stream = response;
      return;
    }
    const message = JSON.parse(await readBody(request)) as Rpc;
    response.writeHead(202).end();
    if (message.id !== undefined) {
      const reply = { jsonrpc: '2.0', id: message.id, result: answerOf(message) };
      stream?.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
    }
  };
  const route = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', base);
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      json(response, 200, { resource: `${base}/sse`, authorization_servers: [base] });
    } else if (url.pathname === '/.well-known/oauth-authorization-server') {
      json(response, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    } else if (url.pathname === '/register' && request.method === 'POST') {
      state.registrations += 1;
      const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
      json(response, 201, { ...body, client_id: `client-${String(state.registrations)}` });
    } else if (url.pathname === '/authorize') {
      authorize(url, response);
    } else if (url.pathname === '/token' && request.method === 'POST') {
      await token(request, response);
    } else if (url.pathname === '/sse' || url.pathname === '/messages') {
      await mcp(request, response);
    } else {
      response.writeHead(404).end();
    }
  };
  const server: Server = createServer((request, response) => void route(request, response));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return Object.assign(fixture, {
    base,
    url: `${base}/sse`,
    authorizations: state.authorizations,
    grants: state.grants,
    get registrations() {
      return state.registrations;
    },
    validTokens: state.validTokens,
    close: () =>
      new Promise<void>((resolve) => {
        stream?.end();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}

/** 扮演系统浏览器：打开授权地址，跟随它重定向到本机回调。返回回调的 HTTP 状态。 */
export async function completeInBrowser(authorizationUrl: string): Promise<number> {
  const redirect = await fetch(authorizationUrl, { redirect: 'manual' });
  const location = redirect.headers.get('location');
  if (location === null) {
    throw new Error('授权端点没有重定向');
  }
  const callback = await fetch(location);
  await callback.text();
  return callback.status;
}
