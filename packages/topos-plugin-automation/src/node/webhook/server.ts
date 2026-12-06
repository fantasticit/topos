import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { verifyWebhookRequest, type WebhookRejectReason } from './auth.js';
import type { WebhookSettings } from './store.js';

/** 正文只用于签名校验，不交给任务；超过这个大小直接拒收。 */
export const WEBHOOK_BODY_LIMIT = 1024 * 1024;
const PATH = /^\/hooks\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u;

export type WebhookServerState =
  | { readonly status: 'stopped' }
  | { readonly status: 'listening'; readonly port: number; readonly host: string }
  | { readonly status: 'port-in-use'; readonly port: number }
  | { readonly status: 'failed'; readonly port: number };

/** 一次调用落到哪条任务上、怎么处置；由后台服务按任务文档与密钥回答。 */
export interface WebhookTarget {
  readonly secret: string;
  readonly enabled: boolean;
}

export interface WebhookServerDeps {
  /** 任务不存在、或不是 Webhook 触发时回 `null`（404，不计数）。 */
  target(taskId: string): Promise<WebhookTarget | null>;
  reject(taskId: string, reason: WebhookRejectReason, remote: string): Promise<void>;
  /** 鉴权通过且任务启用：记下调用并触发一次运行；未能提交时回 `false`（409）。 */
  trigger(taskId: string): Promise<boolean>;
  onError(error: unknown): void;
}

/** 缺省只监听本机；局域网开关打开时才监听所有地址。 */
export function webhookHostOf(settings: WebhookSettings): string {
  return settings.lan ? '0.0.0.0' : '127.0.0.1';
}

function readBody(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > WEBHOOK_BODY_LIMIT) {
        resolve(null);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function reply(response: ServerResponse, status: number): void {
  if (!response.headersSent) {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  }
  response.end();
}

async function handle(
  deps: WebhookServerDeps,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const taskId = PATH.exec(new URL(request.url ?? '/', 'http://127.0.0.1').pathname)?.[1];
  if (taskId === undefined) {
    return reply(response, 404);
  }
  if (request.method !== 'POST') {
    return reply(response, 405);
  }
  const target = await deps.target(taskId);
  if (target === null) {
    return reply(response, 404);
  }
  const body = await readBody(request);
  if (body === null) {
    return reply(response, 413);
  }
  const verdict = verifyWebhookRequest({ secret: target.secret, headers: request.headers, body });
  if (!verdict.ok) {
    await deps.reject(taskId, verdict.reason, request.socket.remoteAddress ?? '');
    return reply(response, 401);
  }
  // 鉴权在前：未带密钥的调用方不该从状态码里看出任务是否停用。
  if (!target.enabled) {
    return reply(response, 403);
  }
  return reply(response, (await deps.trigger(taskId)) ? 202 : 409);
}

/**
 * 本机 Webhook 服务。所有 Webhook 任务共用一个端口；端口被占用时不重试别的端口
 * （调用方手里的地址会对不上），只把状态报给界面，等用户改端口后 `restart`。
 */
export function createWebhookServer(deps: WebhookServerDeps) {
  let server: Server | undefined;
  let state: WebhookServerState = { status: 'stopped' };
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      const current = server;
      server = undefined;
      state = { status: 'stopped' };
      if (current === undefined) {
        resolve();
        return;
      }
      current.close(() => resolve());
      current.closeAllConnections();
    });
  const start = (settings: WebhookSettings): Promise<WebhookServerState> =>
    new Promise((resolve) => {
      const host = webhookHostOf(settings);
      const made = createServer((request, response) => {
        handle(deps, request, response).catch((error: unknown) => {
          deps.onError(error);
          reply(response, 500);
        });
      });
      made.once('error', (error: NodeJS.ErrnoException) => {
        state =
          error.code === 'EADDRINUSE'
            ? { status: 'port-in-use', port: settings.port }
            : { status: 'failed', port: settings.port };
        if (error.code !== 'EADDRINUSE') {
          deps.onError(error);
        }
        resolve(state);
      });
      made.listen(settings.port, host, () => {
        server = made;
        state = { status: 'listening', port: settings.port, host };
        resolve(state);
      });
    });
  // 重启串行：两次改设置挨得很近时，后一次必须等前一次的监听落定再关。
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };
  return {
    state: (): WebhookServerState => state,
    restart: (settings: WebhookSettings): Promise<WebhookServerState> =>
      serial(async () => {
        await stop();
        return start(settings);
      }),
    stop: (): Promise<void> => serial(stop),
  };
}

export type WebhookServer = ReturnType<typeof createWebhookServer>;
