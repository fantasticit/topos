/**
 * 设置页的 control：读、重新检测、保存、打开浏览器。判据只有侦测器一处；启动检测只在保存与
 * 重新检测时做；保存被拒不落盘；打开浏览器用的是该用户的那一个内核。
 */
import { describe, expect, it, vi } from 'vitest';
import type { DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import type { LocalKernelInput } from '@/kernel/index.js';
import type { ProbeResult } from '@/probe.js';
import {
  createSettingsControl,
  SETTINGS_CLEAR,
  SETTINGS_METHODS,
  SETTINGS_OPEN,
  SETTINGS_READ,
  SETTINGS_REDETECT,
  SETTINGS_SAVE,
  SETTINGS_SITE_POLICY,
} from '@/settings-control.js';
import { createSitePolicies } from '@/authority/site-policies.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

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
  const stores = new Map<string, ReturnType<typeof memoryDocs>>();
  const storeOf = (dir: string) => {
    const existing = stores.get(dir) ?? memoryDocs();
    stores.set(dir, existing);
    return existing;
  };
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
  const launcher = fakeLauncher();
  const created: LocalKernelInput[] = [];
  /** 「清空资料」这一步：记下是哪份资料目录被清空，可设成失败。 */
  const wipe = { dirs: [] as string[], failure: undefined as Error | undefined };
  const kernels = createKernelRegistry();
  const policies = createSitePolicies();
  const control = createSettingsControl({
    policies,
    detector,
    kernels,
    createKernel: (input) => {
      created.push(input);
      return createBrowserKernel({
        launch: launcher.launch,
        wipeProfile: async () => {
          if (wipe.failure !== undefined) {
            throw wipe.failure;
          }
          wipe.dirs.push(input.profileDir);
        },
      });
    },
  });
  const contextOf = (userId: string) =>
    ({
      userId,
      runtime: {
        layout: { user: (id: string) => ({ dataDir: (name: string) => `/data/${id}/${name}` }) },
        storage: { createDocStore: (dir: string) => storeOf(dir).docs },
      },
    }) as unknown as PluginControlContext;
  const call = (method: string, params: Record<string, unknown> = {}, userId = 'u1') =>
    control.handle(contextOf(userId), method, params) as Promise<Record<string, unknown>>;
  const filesOf = (userId: string) => storeOf(`/data/${userId}/browser-automation`).files;
  return { call, probe, launcher, created, kernels, filesOf, control, wipe, policies };
}

describe('读取与重新检测', () => {
  it('读设置只定位不启动；重新检测做一次启动检测并记下版本，之后再读带出版本', async () => {
    const { call, probe } = harness([CHROME]);
    expect(await call(SETTINGS_READ)).toMatchObject({
      revision: 0,
      executable: '',
      status: { available: true, name: 'Google Chrome', executable: CHROME, source: 'standard' },
    });
    expect((await call(SETTINGS_READ)).status).not.toHaveProperty('version');
    expect(probe).not.toHaveBeenCalled();
    expect(await call(SETTINGS_REDETECT)).toMatchObject({
      status: { available: true, version: '131.0.1' },
    });
    expect(probe).toHaveBeenCalledWith(CHROME);
    expect(await call(SETTINGS_READ)).toMatchObject({ status: { version: '131.0.1' } });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('三种不可用各有判据：没找到、配置的路径不可用、启动检测失败', async () => {
    expect(await harness([]).call(SETTINGS_READ)).toMatchObject({
      status: { available: false, reason: 'not-found' },
    });
    const invalid = harness([CHROME]);
    invalid
      .filesOf('u1')
      .set('settings.json', JSON.stringify({ revision: 2, executable: '/gone' }));
    expect(await invalid.call(SETTINGS_READ)).toMatchObject({
      revision: 2,
      executable: '/gone',
      status: { available: false, reason: 'configured-invalid' },
    });
    const failing = harness([CHROME], [{ ok: false }]);
    expect(await failing.call(SETTINGS_REDETECT)).toMatchObject({
      status: { available: false, reason: 'cannot-run' },
    });
  });

  it('拿不到用户数据时不作答', async () => {
    const { control } = harness([CHROME]);
    await expect(
      control.handle({} as PluginControlContext, SETTINGS_READ, {}),
    ).rejects.toMatchObject({ code: 'PLUGIN_RUNTIME_UNAVAILABLE' });
  });
});

describe('保存', () => {
  it('相对路径与不可执行的路径答 rejected，不落盘也不检测', async () => {
    const { call, probe, filesOf } = harness([CHROME]);
    expect(await call(SETTINGS_SAVE, { expectedRevision: 0, executable: 'chrome' })).toMatchObject({
      revision: 0,
      rejected: 'not-absolute',
    });
    expect(
      await call(SETTINGS_SAVE, { expectedRevision: 0, executable: '/opt/missing' }),
    ).toMatchObject({ revision: 0, rejected: 'not-executable' });
    expect(filesOf('u1').size).toBe(0);
    expect(probe).not.toHaveBeenCalled();
  });

  it('有效路径去掉首尾空白后落盘并检测；空串恢复自动查找', async () => {
    const { call, probe } = harness([CHROME, '/opt/b/chrome']);
    const saved = await call(SETTINGS_SAVE, { expectedRevision: 0, executable: ' /opt/b/chrome ' });
    expect(saved).toMatchObject({
      revision: 1,
      executable: '/opt/b/chrome',
      status: { available: true, executable: '/opt/b/chrome', source: 'configured' },
    });
    expect(saved).not.toHaveProperty('rejected');
    expect(probe).toHaveBeenCalledWith('/opt/b/chrome');
    expect(await call(SETTINGS_SAVE, { expectedRevision: 1, executable: '' })).toMatchObject({
      revision: 2,
      executable: '',
      status: { executable: CHROME, source: 'standard' },
    });
  });

  it('乐观并发：版本对不上时拒绝，已存的值不变', async () => {
    const { call } = harness([CHROME, '/opt/b/chrome']);
    await call(SETTINGS_SAVE, { expectedRevision: 0, executable: '/opt/b/chrome' });
    await expect(call(SETTINGS_SAVE, { expectedRevision: 0, executable: CHROME })).rejects.toThrow(
      'BROWSER_SETTINGS_CONFLICT',
    );
    expect(await call(SETTINGS_READ)).toMatchObject({ revision: 1, executable: '/opt/b/chrome' });
  });

  it('各用户的设置互不可见', async () => {
    const { call } = harness([CHROME, '/opt/b/chrome']);
    await call(SETTINGS_SAVE, { expectedRevision: 0, executable: '/opt/b/chrome' }, 'u1');
    expect(await call(SETTINGS_READ, {}, 'u2')).toMatchObject({ revision: 0, executable: '' });
  });
});

describe('打开浏览器', () => {
  it('用该用户的内核启动浏览器并把窗口带到前台；程序路径由后端定，不认入参', async () => {
    const { call, launcher, created } = harness([CHROME]);
    const answer = await call(SETTINGS_OPEN, { executable: '/tmp/other' });
    expect(answer).toMatchObject({ status: { available: true, executable: CHROME } });
    expect(launcher.launches).toBe(1);
    expect(launcher.browser.showCalls).toBe(1);
    expect(created).toEqual([
      expect.objectContaining({
        executable: CHROME,
        profileDir: '/data/u1/browser-automation/profile',
      }),
    ]);
  });

  it('再点一次沿用同一个内核与同一个浏览器，只再带到前台一次', async () => {
    const { call, launcher, created } = harness([CHROME]);
    await call(SETTINGS_OPEN);
    await call(SETTINGS_OPEN);
    expect(created).toHaveLength(1);
    expect(launcher.launches).toBe(1);
    expect(launcher.browser.showCalls).toBe(2);
  });

  it('与工具共用同一份内核登记：已有内核时不另建', async () => {
    const { call, launcher, created, kernels } = harness([CHROME]);
    const existing = createBrowserKernel({ launch: launcher.launch });
    await kernels.acquire('u1', CHROME, () => existing);
    await call(SETTINGS_OPEN);
    expect(created).toHaveLength(0);
    expect(existing.isRunning()).toBe(true);
  });

  it('保存了另一个浏览器程序：下一次打开关掉原来的浏览器，用新程序启动', async () => {
    const { call, launcher, created } = harness([CHROME, '/opt/b/chrome']);
    await call(SETTINGS_OPEN);
    await call(SETTINGS_SAVE, { expectedRevision: 0, executable: '/opt/b/chrome' });
    await call(SETTINGS_OPEN);
    expect(created.map((input) => input.executable)).toEqual([CHROME, '/opt/b/chrome']);
    expect(launcher.launches).toBe(2);
    expect(launcher.browsers[0]?.closeCalls).toBe(1);
    expect(launcher.browsers[1]).toMatchObject({ showCalls: 1, closeCalls: 0 });
    // 清空路径回到自动查找，生效的程序又变了，同样要换。
    await call(SETTINGS_SAVE, { expectedRevision: 1, executable: '' });
    await call(SETTINGS_OPEN);
    expect(created.map((input) => input.executable)).toEqual([CHROME, '/opt/b/chrome', CHROME]);
    expect(launcher.browsers[1]?.closeCalls).toBe(1);
  });

  it('保存或重新检测后生效的程序没变：浏览器不关，沿用同一个内核', async () => {
    const { call, launcher, created } = harness([CHROME]);
    await call(SETTINGS_OPEN);
    // 手填的路径与自动找到的是同一个程序。
    await call(SETTINGS_SAVE, { expectedRevision: 0, executable: CHROME });
    await call(SETTINGS_REDETECT);
    await call(SETTINGS_OPEN);
    expect(created).toHaveLength(1);
    expect(launcher.launches).toBe(1);
    expect(launcher.browser).toMatchObject({ showCalls: 2, closeCalls: 0 });
  });

  it('浏览器不可用时不启动，照实答状态', async () => {
    const { call, launcher, created } = harness([]);
    expect(await call(SETTINGS_OPEN)).toMatchObject({
      status: { available: false, reason: 'not-found' },
    });
    expect(created).toHaveLength(0);
    expect(launcher.launches).toBe(0);
  });

  it('启动失败时答「无法启动」，不抛给界面', async () => {
    const { call, launcher } = harness([CHROME]);
    launcher.failure = new Error('spawn failed');
    expect(await call(SETTINGS_OPEN)).toMatchObject({
      revision: 0,
      status: { available: false, reason: 'cannot-run' },
    });
  });
});

describe('清除浏览数据', () => {
  it('关掉该用户的浏览器并清空他的资料目录，答成功；资料目录由后端定，不认入参', async () => {
    const { call, launcher, created, wipe } = harness([CHROME]);
    await call(SETTINGS_OPEN);
    expect(await call(SETTINGS_CLEAR, { profileDir: '/tmp/other', dataDir: '/' })).toEqual({
      cleared: true,
    });
    expect(launcher.browser.closeCalls).toBe(1);
    expect(wipe.dirs).toEqual(['/data/u1/browser-automation/profile']);
    expect(created).toEqual([
      expect.objectContaining({
        profileDir: '/data/u1/browser-automation/profile',
        dataDir: '/data/u1/browser-automation',
      }),
    ]);
  });

  it('清除之后「打开浏览器」照常重新启动，用的还是同一个内核', async () => {
    const { call, launcher, created } = harness([CHROME]);
    await call(SETTINGS_OPEN);
    await call(SETTINGS_CLEAR);
    expect(await call(SETTINGS_OPEN)).toMatchObject({ status: { available: true } });
    expect(created).toHaveLength(1);
    expect(launcher.launches).toBe(2);
    expect(launcher.browser).toMatchObject({ showCalls: 1, closeCalls: 0 });
  });

  it('浏览器没在运行也能清除，不为此启动浏览器', async () => {
    const { call, launcher, wipe } = harness([CHROME]);
    expect(await call(SETTINGS_CLEAR)).toEqual({ cleared: true });
    expect(wipe.dirs).toHaveLength(1);
    expect(launcher.launches).toBe(0);
  });

  it('只清发起的那个用户：别的用户的浏览器与资料不动', async () => {
    const { call, launcher, wipe } = harness([CHROME]);
    await call(SETTINGS_OPEN, {}, 'u1');
    await call(SETTINGS_OPEN, {}, 'u2');
    await call(SETTINGS_CLEAR, {}, 'u2');
    expect(wipe.dirs).toEqual(['/data/u2/browser-automation/profile']);
    expect(launcher.browsers.map((browser) => browser.closeCalls)).toEqual([0, 1]);
  });

  it('清不掉时答失败，不抛给界面；之后可以重试', async () => {
    const { call, wipe } = harness([CHROME]);
    wipe.failure = new Error('EBUSY');
    expect(await call(SETTINGS_CLEAR)).toEqual({ cleared: false });
    wipe.failure = undefined;
    expect(await call(SETTINGS_CLEAR)).toEqual({ cleared: true });
  });

  it('浏览器不可用时答失败，不建内核也不清空', async () => {
    const { call, created, wipe } = harness([]);
    expect(await call(SETTINGS_CLEAR)).toEqual({ cleared: false });
    expect(created).toHaveLength(0);
    expect(wipe.dirs).toEqual([]);
  });
});

describe('网站访问审批', () => {
  it('没存过时是「仅在操作网页时询问」；读设置当场记下，工具按它判', async () => {
    const { call, policies } = harness([CHROME]);
    expect(policies.of('u1')).toBeUndefined();
    expect(await call(SETTINGS_READ)).toMatchObject({ sitePolicy: 'interactions' });
    expect(policies.of('u1')).toBe('interactions');
  });

  it('保存后落盘并当场生效；程序路径不受影响；只改发起的那个用户', async () => {
    const { call, policies, filesOf } = harness([CHROME, '/opt/b/chrome']);
    await call(SETTINGS_SAVE, { expectedRevision: 0, executable: '/opt/b/chrome' });
    const saved = await call(SETTINGS_SITE_POLICY, {
      expectedRevision: 1,
      sitePolicy: 'every-site',
    });
    expect(saved).toMatchObject({
      revision: 2,
      executable: '/opt/b/chrome',
      sitePolicy: 'every-site',
      status: { available: true },
    });
    expect(policies.of('u1')).toBe('every-site');
    expect(policies.of('u2')).toBeUndefined();
    expect(JSON.parse(filesOf('u1').get('settings.json') ?? '{}')).toMatchObject({
      sitePolicy: 'every-site',
      executable: '/opt/b/chrome',
    });
  });

  it('不认识的值与版本冲突都拒绝，不落盘，生效值不变', async () => {
    const { call, policies } = harness([CHROME]);
    await call(SETTINGS_READ);
    await expect(
      call(SETTINGS_SITE_POLICY, { expectedRevision: 0, sitePolicy: 'never' }),
    ).rejects.toThrow('BROWSER_SITE_POLICY_INVALID');
    await expect(
      call(SETTINGS_SITE_POLICY, { expectedRevision: 5, sitePolicy: 'every-site' }),
    ).rejects.toThrow('BROWSER_SETTINGS_CONFLICT');
    expect(policies.of('u1')).toBe('interactions');
    expect(await call(SETTINGS_READ)).toMatchObject({ revision: 0, sitePolicy: 'interactions' });
  });
});

describe('方法表', () => {
  it('六个方法都由同一个 control 处理', () => {
    expect([...SETTINGS_METHODS].sort()).toEqual(
      [
        SETTINGS_CLEAR,
        SETTINGS_OPEN,
        SETTINGS_READ,
        SETTINGS_REDETECT,
        SETTINGS_SAVE,
        SETTINGS_SITE_POLICY,
      ].sort(),
    );
  });
});
