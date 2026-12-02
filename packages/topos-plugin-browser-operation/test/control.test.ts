import { expect, it, vi } from 'vitest';
import { createBrowserControl } from '@/control.js';
import { createBrowserDetector } from '@/detect.js';
import type { PluginControlContext } from '@topos/plugin-node-api';
it('控制入口按用户与工作区隔离，远端调用不能批准，用户退出关闭进程', async () => {
  const close = vi.fn();
  const perform = vi.fn(async () => ({ title: 'page' }));
  const open = vi.fn(async () => ({ close, perform }));
  const detector = createBrowserDetector({
    facts: () => ({
      platform: 'linux',
      env: {},
      homedir: '/home/someone',
      isExecutable: (file) => file === '/usr/bin/chromium',
    }),
    probe: async () => ({ ok: true }),
  });
  const runtime = createBrowserControl(open, detector);
  const context = {
    home: '/tmp/q4',
    userId: 'u1',
    workspaceId: 'w1',
    sessions: { exists: async () => true },
    runtime: {
      layout: { user: () => ({ dataDir: () => '/tmp/q4-private' }) },
      storage: { createDocStore: () => ({ read: async () => null }) },
    },
  } as unknown as PluginControlContext;
  const call = (method: string, params = {}) => runtime.control.handle(context, method, params);
  await expect(call('browser-operation.open', { taskId: 't1' })).resolves.toMatchObject({
    state: 'ready',
    authorized: false,
  });
  await expect(
    runtime.control.handle(
      { ...context, peerCaller: { id: 'other', version: '1.0.0', generation: 1 } },
      'browser-operation.grant',
      {
        taskId: 't1',
        origins: ['http://127.0.0.1'],
        actions: ['inspect'],
        expiresAt: Date.now() + 1000,
      },
    ),
  ).rejects.toMatchObject({ code: 'BROWSER_LOCAL_APPROVAL_REQUIRED' });
  await call('browser-operation.grant', {
    taskId: 't1',
    origins: ['http://127.0.0.1'],
    actions: ['inspect'],
    expiresAt: Date.now() + 1000,
  });
  await expect(
    call('browser-operation.execute', { taskId: 't1', action: { kind: 'inspect' } }),
  ).resolves.toEqual({ title: 'page' });
  await expect(
    runtime.control.handle({ ...context, workspaceId: 'w2' }, 'browser-operation.execute', {
      taskId: 't1',
      action: { kind: 'inspect' },
    }),
  ).rejects.toThrow('BROWSER_SCOPE_MISMATCH');
  expect(
    await runtime.control.handle({ ...context, userId: 'u2' }, 'browser-operation.read', {}),
  ).toMatchObject({ ready: false });
  expect(
    await runtime.control.handle({ ...context, workspaceId: 'w2' }, 'browser-operation.read', {}),
  ).toMatchObject({ ready: false });
  expect(await call('browser-operation.read', { taskId: 't2' })).toMatchObject({ ready: false });
  await expect(call('browser-operation.cancel', { taskId: 't2' })).rejects.toThrow(
    'BROWSER_SCOPE_MISMATCH',
  );
  expect(close).not.toHaveBeenCalled();
  runtime.closeUser('u1');
  expect(close).toHaveBeenCalledTimes(1);
  expect(perform).toHaveBeenCalledTimes(1);
});
