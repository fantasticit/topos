/**
 * 设置、重新检测与就绪自报：判据只有 `detector.status` 一处；启动检测只在保存与重新检测时做；
 * 保存被拒不落盘；就绪答复的形状必须能被平台契约认出来（此前答的是连接状态，平台认不得）。
 */
import { describe, expect, it, vi } from 'vitest';
import type { DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { pluginReadinessOf } from '@topos/plugin-contract';
import { createBrowserControl } from '@/control.js';
import { createBrowserDetector } from '@/detect.js';
import type { ProbeResult } from '@/probe.js';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function memoryDocs() {
  const files = new Map<string, string>();
  const docs = {
    exists: async (key: string) => files.has(key),
    delete: async (key: string) => files.delete(key),
    list: async () => [...files.keys()],
    read: async (key: string) => files.get(key) ?? null,
    write: async (key: string, value: string) => {
      files.set(key, value);
    },
    runExclusive: async <T>(_key: string, action: () => Promise<T>) => action(),
  } as DocStore;
  return { docs, files };
}

function harness(present: string[], answers: ProbeResult[] = [{ ok: true, version: '131.0.1' }]) {
  const { docs, files } = memoryDocs();
  const probe = vi.fn(
    async () => answers[Math.min(probe.mock.calls.length - 1, answers.length - 1)]!,
  );
  const detector = createBrowserDetector({
    facts: () => ({
      platform: 'darwin',
      env: {},
      homedir: '/Users/someone',
      isExecutable: (file) => present.includes(file),
    }),
    probe,
  });
  const open = vi.fn(async () => ({ close: vi.fn(), perform: vi.fn() }));
  const runtime = createBrowserControl(open, detector);
  const context = {
    home: '/tmp/q4',
    userId: 'u1',
    workspaceId: 'w1',
    sessions: { exists: async () => true },
    runtime: {
      layout: { user: () => ({ dataDir: () => '/tmp/q4-private' }) },
      storage: { createDocStore: () => docs },
    },
  } as unknown as PluginControlContext;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    runtime.control.handle(context, method, params) as Promise<Record<string, unknown>>;
  return { call, probe, open, files };
}

describe('浏览器设置与检测', () => {
  it('读设置只定位不启动；重新检测起一次无界面浏览器并记下版本，之后再读带出版本', async () => {
    const { call, probe } = harness([CHROME]);
    expect(await call('browser-operation.settings.read')).toMatchObject({
      executable: '',
      status: { available: true, name: 'Google Chrome', executable: CHROME, source: 'standard' },
    });
    expect((await call('browser-operation.settings.read')).status).not.toHaveProperty('version');
    expect(probe).not.toHaveBeenCalled();
    expect(await call('browser-operation.settings.redetect')).toMatchObject({
      status: { available: true, version: '131.0.1' },
    });
    expect(probe).toHaveBeenCalledWith(CHROME);
    expect(await call('browser-operation.settings.read')).toMatchObject({
      status: { version: '131.0.1' },
    });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('启动检测失败判为无法启动；没找到与配置不可用各有判据', async () => {
    const failing = harness([CHROME], [{ ok: false }]);
    expect(await failing.call('browser-operation.settings.redetect')).toMatchObject({
      status: { available: false, reason: 'cannot-run' },
    });
    expect(await harness([]).call('browser-operation.settings.read')).toMatchObject({
      status: { available: false, reason: 'not-found' },
    });
  });

  it('保存：相对路径与不可执行的路径答 rejected、不落盘也不检测；有效路径落盘后检测；空串恢复自动', async () => {
    const { call, probe, files } = harness([CHROME, '/opt/b/chrome']);
    expect(
      await call('browser-operation.settings.save', { expectedRevision: 0, executable: 'chrome' }),
    ).toMatchObject({ revision: 0, rejected: 'not-absolute' });
    expect(
      await call('browser-operation.settings.save', {
        expectedRevision: 0,
        executable: '/opt/missing',
      }),
    ).toMatchObject({ revision: 0, rejected: 'not-executable' });
    expect(files.size).toBe(0);
    expect(probe).not.toHaveBeenCalled();
    const saved = await call('browser-operation.settings.save', {
      expectedRevision: 0,
      executable: ' /opt/b/chrome ',
    });
    expect(saved).toMatchObject({
      revision: 1,
      executable: '/opt/b/chrome',
      status: { available: true, executable: '/opt/b/chrome', source: 'configured' },
    });
    expect(saved).not.toHaveProperty('rejected');
    expect(probe).toHaveBeenCalledWith('/opt/b/chrome');
    expect(
      await call('browser-operation.settings.save', { expectedRevision: 1, executable: '' }),
    ).toMatchObject({ revision: 2, executable: '', status: { executable: CHROME } });
  });

  it('就绪自报：可用答就绪；三种不可用各答一句话，形状都能被平台认出', async () => {
    expect(pluginReadinessOf(await harness([CHROME]).call('browser-operation.readiness'))).toEqual({
      ready: true,
    });
    const failing = harness([CHROME], [{ ok: false }]);
    await failing.call('browser-operation.settings.redetect');
    const answers = [
      await harness([]).call('browser-operation.readiness'),
      await failing.call('browser-operation.readiness'),
    ];
    const invalid = harness([CHROME]);
    await invalid.call('browser-operation.settings.save', {
      expectedRevision: 0,
      executable: CHROME,
    });
    invalid.files.set('settings.json', JSON.stringify({ revision: 2, executable: '/opt/gone' }));
    answers.push(await invalid.call('browser-operation.readiness'));
    for (const answer of answers) {
      expect(pluginReadinessOf(answer)).toMatchObject({ ready: false });
    }
    expect(new Set(answers.map((answer) => answer.needsConfig)).size).toBe(3);
  });
});

describe('打开浏览器', () => {
  it('路径由后端解析：不认前端传来的路径；没找到时拒绝且不启动进程', async () => {
    const found = harness([CHROME]);
    await found.call('browser-operation.open', { taskId: 't1', executable: '/tmp/other' });
    expect(found.open).toHaveBeenCalledWith(CHROME, expect.any(String), expect.any(Function));
    const missing = harness([]);
    await expect(missing.call('browser-operation.open', { taskId: 't1' })).rejects.toMatchObject({
      code: 'BROWSER_EXECUTABLE_NOT_FOUND',
    });
    expect(missing.open).not.toHaveBeenCalled();
  });
});
