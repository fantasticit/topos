/**
 * **旧 `toposKernel` 轨在桌面宿主上一处都够不着**（design §23.1，tasks §10.1）。
 *
 * 五个曾经触发旧轨装配的入口逐个走一遍——运行、打开工作区、命令列表、召唤目录、
 * 插件资源请求——断言 core 那套旧加载链（`bootKernelPlugins` 一族）一次都没被调用。
 * 恢复 `run-wiring.ts` / `workspace-prompt-dirs.ts` 里任何一条旧 import，这里当场红。
 *
 * 同一份用例还守两件「删除之后不能留下的空壳」：五条 `plugin.kernel.*` 方法回
 * method-not-found；`/plugin-asset/` 路由回 404。以及删除不能顺手带走的那一块：
 * **不注入任何专家包来源时，召唤目录里仍有随仓预制的专家**。
 *
 * A3 删除 core 的旧导出之后，这里的探针会全部落空（`typeof` 不是函数就不包），
 * 届时由 A3 把探针那一半删掉；源码门禁 `test/package/kernel-track-removed.test.ts` 留着。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { serveHttp } from '@/http-face.js';
import { createTicketBook } from '@/ticket.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const probe = vi.hoisted(() => ({
  legacy: [
    'bootKernelPlugins',
    'surveyKernelPlugins',
    'createKernelPluginRegistry',
    'revokeKernelPluginTrust',
    'promptDirectoriesMissedByOpenWorkspace',
  ] as const,
  touched: [] as string[],
}));

vi.mock('@topos/core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const wrapped: Record<string, unknown> = { ...actual };
  for (const name of probe.legacy) {
    const original = actual[name];
    if (typeof original === 'function') {
      wrapped[name] = (...args: unknown[]): unknown => {
        probe.touched.push(name);
        return (original as (...input: unknown[]) => unknown)(...args);
      };
    }
  }
  return wrapped;
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function replyingTransport(): ModelTransport {
  return {
    id: 'replying',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runOnce(host: ToposHost): Promise<void> {
  await host.createSession('s-legacy', 'w1');
  const idle = new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
  await host.submit('s-legacy', '你好', 'workspace-write');
  await idle;
}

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
  it('运行、打开工作区、命令列表、召唤与资源请求都不触达旧加载链', async () => {
    probe.touched.length = 0;
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await runOnce(host);
        expect((await call(host, 'plugin.commands')).error).toBeUndefined();
        expect((await call(host, 'summon.list', { workspaceId: 'w1' })).error).toBeUndefined();
        await httpStatus(host, '/plugin-asset/demo/index.js');
      },
      { transport: replyingTransport() },
    );

    expect(probe.touched).toEqual([]);
  });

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
