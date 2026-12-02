import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';

export interface PluginOAuthCallback {
  state: string;
  signal: AbortSignal;
  redirectUri: string;
  completion: Promise<void>;
  close: () => void;
}

/** 单次授权占有独立回环端口；state 与 code 不进入日志或持久化存储。 */
export async function createPluginOAuthCallback(
  onCode: (code: string) => Promise<void>,
): Promise<PluginOAuthCallback> {
  const state = randomBytes(32).toString('base64url');
  const controller = new AbortController();
  let used = false;
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const completion = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  // 回调可能晚于调用方取消；始终消费拒绝，错误仍可通过 completion 读取。
  void completion.catch(() => undefined);
  const close = () => {
    used = true;
    controller.abort();
    reject(new Error('授权等待已结束，请重新连接。'));
    clearTimeout(timer);
    server.close();
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const incoming = Buffer.from(url.searchParams.get('state') ?? '');
    const expected = Buffer.from(state);
    const valid =
      request.method === 'GET' &&
      url.pathname === '/callback' &&
      !used &&
      incoming.length === expected.length &&
      timingSafeEqual(incoming, expected) &&
      url.searchParams.getAll('state').length === 1 &&
      url.searchParams.getAll('code').length === 1 &&
      !url.searchParams.has('error') &&
      Boolean(url.searchParams.get('code')) &&
      (url.searchParams.get('code')?.length ?? 0) <= 8192;
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    if (!valid) {
      response.writeHead(400).end('授权回调无效，请返回应用重新连接。');
      return;
    }
    used = true;
    void onCode(url.searchParams.get('code')!).then(
      () => {
        response.end('授权已完成，可以返回应用。');
        resolve();
        close();
      },
      () => {
        response.writeHead(400).end('授权未完成，请返回应用重新连接。');
        reject(new Error('授权交换失败，请重新连接。'));
        close();
      },
    );
  });
  const timer = setTimeout(() => {
    reject(new Error('授权等待已过期，请重新连接。'));
    close();
  }, 300_000);
  timer.unref();
  try {
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(0, '127.0.0.1', done);
    });
  } catch (error) {
    close();
    throw error;
  }
  const address = server.address();
  if (address === null || typeof address === 'string') {
    close();
    throw new Error('无法建立本机授权回调。');
  }
  return {
    state,
    signal: controller.signal,
    redirectUri: `http://127.0.0.1:${address.port}/callback`,
    completion,
    close,
  };
}
