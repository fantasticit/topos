import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { expect, it, vi } from 'vitest';
import { inferenceControl } from '@/node/control.js';
it('控制入口隔离用户、原子修订配置并阻止未确认操作', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'inference-control-'));
  const runtime = createProcessContext({ home, homedir: home });
  const call = (userId: string, method: string, params = {}) =>
    inferenceControl.handle({ home, runtime, userId }, method, params);
  try {
    expect(await call('a', 'inference.read')).toMatchObject({ endpoint: null, revision: 0 });
    await expect(
      call('a', 'inference.configure', { endpoint: 'https://localhost:11434', revision: 0 }),
    ).rejects.toThrow();
    expect(
      await call('a', 'inference.configure', { endpoint: 'http://localhost:11434', revision: 0 }),
    ).toMatchObject({ endpoint: 'http://127.0.0.1:11434', revision: 1 });
    await expect(
      call('a', 'inference.configure', { endpoint: 'http://localhost:11434', revision: 0 }),
    ).rejects.toThrow();
    expect(await call('b', 'inference.read')).toMatchObject({ endpoint: null, revision: 0 });
    await expect(call('a', 'inference.pull', { model: 'm' })).rejects.toThrow();
    await expect(call('a', 'inference.remove', { model: 'm' })).rejects.toThrow();
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('重新打开设置可读取当前用户的活动拉取，不泄露另一用户的操作身份', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'inference-reopen-'));
  const runtime = createProcessContext({ home, homedir: home });
  const call = (userId: string, method: string, params = {}) =>
    inferenceControl.handle({ home, runtime, userId }, method, params);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (_url, options: RequestInit) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('已取消', 'AbortError')),
            { once: true },
          );
        }),
    ),
  );
  try {
    await call('a', 'inference.configure', { revision: 0, endpoint: 'http://127.0.0.1:11434' });
    const started = (await call('a', 'inference.pull', { model: 'model', confirm: true })) as {
      operationId: string;
    };
    expect(await call('a', 'inference.read')).toMatchObject({
      activePull: { operationId: started.operationId, phase: 'pulling' },
    });
    expect(await call('b', 'inference.read')).toMatchObject({ activePull: null });
    await call('a', 'inference.cancel', { operationId: started.operationId });
  } finally {
    vi.unstubAllGlobals();
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
