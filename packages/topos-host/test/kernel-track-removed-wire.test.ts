/**
 * **旧 `toposKernel` 轨在桌面宿主上一处都够不着**（design §23.1，tasks §10.1）。
 *
 * 守两件「删除之后不能留下的空壳」：五条 `plugin.kernel.*` 方法回 method-not-found；
 * `/plugin-asset/` 路由回 404。以及删除不能顺手带走的那一块：
 * **不注入任何专家包来源时，召唤目录里仍有随仓预制的专家**。
 *
 * 从前这里还有一组探针，包住 core 的旧加载链（`bootKernelPlugins` 一族）断言它一次都
 * 没被调用；A3（tasks §10.3）把那些导出从 core 删掉之后探针无物可包，随之删除。
 * 「不 import 旧轨」由源码门禁 `test/package/kernel-track-removed.test.ts` 与 core 的
 * `test/package/kernel-track-removed.test.ts`（旧轨符号已不在任何公开入口上）共同守着。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { serveHttp } from '@/http-face.js';
import { createTicketBook } from '@/ticket.js';

import { openWorkspace, withHost } from './support.js';

async function call(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  return (await dispatchControl(host, { jsonrpc: '2.0', id: method, method, params })) as {
    readonly result?: unknown;
    readonly error?: { readonly code?: number };
  };
}

async function httpStatus(host: ToposHost, pathname: string): Promise<number> {
  let status = 0;
  const response = {
    writeHead(code: number): unknown {
      status = code;
      return response;
    },
    end(): void {},
  };
  await serveHttp({
    host,
    tickets: createTicketBook(),
    request: { method: 'GET' } as IncomingMessage,
    response: response as unknown as ServerResponse,
    url: new URL(pathname, 'http://127.0.0.1'),
  });
  return status;
}

describe('旧 toposKernel 轨已从桌面宿主删除', () => {
  it('不注入专家包来源时，召唤目录里仍有随仓预制的专家', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await call(host, 'summon.list', { workspaceId: 'w1' });
      const experts = (reply.result as { experts: readonly { id: string }[] }).experts;

      expect(experts.map((one) => one.id)).toContain('ui-designer');
    });
  });

  it('五条 plugin.kernel.* 方法回 method-not-found', async () => {
    await withHost(async (host) => {
      for (const name of ['list', 'approve', 'revoke', 'remove', 'commands']) {
        expect((await call(host, `plugin.kernel.${name}`)).error?.code).toBe(-32601);
      }
    });
  });

  it('/plugin-asset/ 路由回 404', async () => {
    await withHost(async (host) => {
      expect(await httpStatus(host, '/plugin-asset/demo/index.js')).toBe(404);
    });
  });
});
