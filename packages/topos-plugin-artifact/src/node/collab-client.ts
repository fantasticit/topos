import { collabLive, type createCollabLive } from './collab-live.js';

export interface CollabConnectionStatus {
  readonly connected: boolean;
  readonly url?: string;
}

interface Connection {
  readonly url: string;
  readonly token: string;
}

export class CollabRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function serverUrlOf(raw: string): string {
  const url = new URL(raw);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    !['', '/'].includes(url.pathname)
  ) {
    throw new Error('请输入 HTTPS 服务地址；仅本机服务允许 HTTP。');
  }
  return url.origin;
}

async function responseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!response.ok) {
    let code = 'COLLAB_REQUEST_FAILED';
    let message = '协作服务请求失败，请检查连接后重试。';
    try {
      const body = JSON.parse(text) as { code?: unknown; message?: unknown };
      if (typeof body.code === 'string') {
        code = body.code;
      }
      if (typeof body.message === 'string') {
        message = body.message;
      }
    } catch {
      // 反向代理可能返回非 JSON 错误页，不展示给用户。
    }
    throw new CollabRequestError(response.status, code, message);
  }
  return text === '' ? null : (JSON.parse(text) as unknown);
}

export function createCollabClient(
  fetcher: typeof fetch = fetch,
  live: ReturnType<typeof createCollabLive> = collabLive,
) {
  const connections = new Map<string, Connection>();
  const disconnectKey = async (key: string): Promise<void> => {
    const connection = connections.get(key);
    try {
      if (connection !== undefined) {
        await fetcher(`${connection.url}/v1/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${connection.token}` },
        });
      }
    } catch {
      // 离线时仍从本进程撤掉令牌；服务端会话依到期时间失效。
    } finally {
      live.disconnect(key);
      connections.delete(key);
    }
  };
  return {
    async login(key: string, rawUrl: string, email: string, password: string): Promise<void> {
      const url = serverUrlOf(rawUrl);
      const response = await fetcher(`${url}/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const payload = (await responseBody(response)) as { token?: unknown };
      if (typeof payload.token !== 'string' || payload.token === '') {
        throw new Error('协作服务未返回有效会话，请联系管理员。');
      }
      if (connections.has(key)) {
        await disconnectKey(key);
      }
      connections.set(key, { url, token: payload.token });
    },
    status(key: string): CollabConnectionStatus {
      const connection = connections.get(key);
      return connection === undefined
        ? { connected: false }
        : { connected: true, url: connection.url };
    },
    async disconnect(key: string): Promise<void> {
      await disconnectKey(key);
    },
    watch(key: string, pageId: string): void {
      const connection = connections.get(key);
      if (connection === undefined) {
        throw new Error('请先登录协作服务。');
      }
      live.watch(key, connection.url, connection.token, pageId);
    },
    unwatch(key: string, pageId: string): void {
      live.unwatch(key, pageId);
    },
    cursor(key: string, pageId: string, nodeId: string, offset: number, endOffset?: number): void {
      live.cursor(key, pageId, nodeId, offset, endOffset);
    },
    subscribe(key: string, signal: AbortSignal) {
      return live.subscribe(key, signal);
    },
    async request(
      key: string,
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
      path: string,
      body?: unknown,
      signal?: AbortSignal,
    ): Promise<unknown> {
      const connection = connections.get(key);
      if (connection === undefined) {
        throw new Error('请先登录协作服务。');
      }
      if (!path.startsWith('/v1/') || path.includes('..') || path.includes('//')) {
        throw new Error('协作服务请求路径无效。');
      }
      const response = await fetcher(`${connection.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${connection.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal === undefined ? {} : { signal }),
      });
      if (response.status === 401 && connections.get(key) === connection) {
        live.disconnect(key);
        connections.delete(key);
      }
      return responseBody(response);
    },
  };
}

export const collabClient = createCollabClient();
