import { afterEach, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
const transport = vi.hoisted(() => ({
  handler: undefined as undefined | ((req: IncomingMessage, res: ServerResponse) => void),
  stop: vi.fn(),
}));
vi.mock('node:http', () => ({
  createServer: (handler: typeof transport.handler) => {
    transport.handler = handler;
    return {
      once: vi.fn(),
      listen: (_port: number, _host: string, done: () => void) => done(),
      address: () => ({ port: 32199 }),
      close: transport.stop,
    };
  },
}));
import { createPluginOAuthCallback } from '@/plugin-oauth-callback.js';
const close: (() => void)[] = [];
afterEach(() => {
  for (const stop of close.splice(0)) {
    stop();
  }
  vi.clearAllMocks();
});
function request(url: string) {
  return new Promise<number>((resolve) => {
    const response = {
      statusCode: 200,
      setHeader: vi.fn(),
      writeHead(code: number) {
        this.statusCode = code;
        return this;
      },
      end() {
        resolve(this.statusCode);
      },
    };
    transport.handler!(
      { url, method: 'GET' } as IncomingMessage,
      response as unknown as ServerResponse,
    );
  });
}
it('回调拒绝错误 state，仅一次合法回调进入插件，结束后关闭端口', async () => {
  const complete = vi.fn(async () => undefined);
  const flow = await createPluginOAuthCallback(complete);
  close.push(flow.close);
  expect(await request(`/callback?state=${'x'.repeat(flow.state.length)}&code=one`)).toBe(400);
  expect(complete).not.toHaveBeenCalled();
  expect(await request(`/callback?state=${flow.state}&code=one`)).toBe(200);
  await flow.completion;
  expect(complete).toHaveBeenCalledOnce();
  expect(complete).toHaveBeenCalledWith('one');
  expect(transport.stop).toHaveBeenCalled();
  expect(await request(`/callback?state=${flow.state}&code=two`)).toBe(400);
});
it('拒绝错误路径、重复参数与无 code 的授权错误，不调用插件', async () => {
  const complete = vi.fn(async () => undefined);
  const flow = await createPluginOAuthCallback(complete);
  close.push(flow.close);
  expect(await request(`/wrong?state=${flow.state}&code=one`)).toBe(400);
  expect(await request(`/callback?state=${flow.state}&state=${flow.state}&code=one`)).toBe(400);
  expect(await request(`/callback?state=${flow.state}&error=denied`)).toBe(400);
  expect(complete).not.toHaveBeenCalled();
});
