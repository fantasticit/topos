import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProcessContext } from '@topos/core';
import { expect, it, vi } from 'vitest';
import { providerControl } from '@/node/provider-control.js';
import { inferenceControl } from '@/node/control.js';
it('真实控制入口探测成功与失败，返回自有旧地址和真实目录', async () => {
  const home = await mkdtemp(join(tmpdir(), 'provider-detect-'));
  const runtime = createProcessContext({ home, homedir: home });
  const context = { home, runtime, userId: 'a' };
  const call = (method: string, params = {}) =>
    providerControl.handle(context, method, { baseUrl: 'http://localhost:11434/', ...params });
  try {
    let capabilities: string[] = ['completion'];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url) =>
          new Response(
            JSON.stringify(
              String(url).endsWith('/api/show')
                ? { capabilities }
                : { models: [{ name: 'installed', size: 24 }] },
            ),
          ),
      ),
    );
    await inferenceControl.handle(context, 'inference.configure', {
      revision: 0,
      endpoint: 'http://localhost:11434',
    });
    expect(await call('provider.detect')).toMatchObject({
      connected: true,
      baseUrl: 'http://127.0.0.1:11434',
      legacyBaseUrls: ['http://127.0.0.1:11434'],
    });
    expect(await call('provider.listModels')).toEqual([
      { id: 'installed', size: 24, purpose: 'chat' },
    ]);
    capabilities = ['embedding'];
    expect(await call('provider.listModels')).toEqual([
      { id: 'installed', size: 24, purpose: 'embedding' },
    ]);
    capabilities = [];
    expect(await call('provider.listModels')).toEqual([
      { id: 'installed', size: 24, purpose: 'unclassified' },
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('未连接');
      }),
    );
    expect(await call('provider.detect')).toMatchObject({ connected: false });
  } finally {
    vi.unstubAllGlobals();
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
it('拉取进度来自服务流，按用户与端点隔离取消，并报告完成终态', async () => {
  const home = await mkdtemp(join(tmpdir(), 'provider-pull-'));
  const runtime = createProcessContext({ home, homedir: home });
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  let requestSignal: AbortSignal | undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, init: RequestInit) => {
      requestSignal = init.signal ?? undefined;
      return new Response(
        new ReadableStream({
          start(controller) {
            stream = controller;
          },
        }),
      );
    }),
  );
  const call = (method: string, params = {}, userId = 'a') =>
    providerControl.handle({ home, runtime, userId }, method, {
      baseUrl: 'http://127.0.0.1:11434',
      ...params,
    }) as Promise<Record<string, unknown>>;
  try {
    const job = await call('provider.pullModel', { model: 'actual' });
    expect(await call('provider.status')).toMatchObject({
      operationId: job.operationId,
      phase: 'pulling',
    });
    stream.enqueue(new TextEncoder().encode('{"status":"downloading","completed":5,"total":10}\n'));
    await vi.waitFor(async () =>
      expect(await call('provider.status', { operationId: job.operationId })).toMatchObject({
        phase: 'pulling',
        progress: { completed: 5, total: 10 },
      }),
    );
    await expect(call('provider.cancel', { operationId: job.operationId }, 'b')).rejects.toThrow();
    await expect(
      call('provider.cancel', { operationId: job.operationId, baseUrl: 'http://127.0.0.1:11435' }),
    ).rejects.toThrow();
    expect(await call('provider.cancel', { operationId: job.operationId })).toMatchObject({
      phase: 'cancelled',
    });
    expect(requestSignal?.aborted).toBe(true);
    stream.close();
    const next = await call('provider.pullModel', { model: 'actual' });
    stream.enqueue(new TextEncoder().encode('{"status":"success"}\n'));
    stream.close();
    await vi.waitFor(async () =>
      expect(await call('provider.status', { operationId: next.operationId })).toMatchObject({
        phase: 'completed',
      }),
    );
  } finally {
    vi.unstubAllGlobals();
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
