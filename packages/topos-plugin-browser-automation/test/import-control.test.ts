/**
 * 导入登录状态的 control（U29）：经 control 入口，内核是真的、浏览器驱动是假的；Cookie 库与
 * 钥匙串换成用例给的。断言落在写进本插件浏览器的 Cookie 上，以及失败时什么都不外泄。
 */
import { createCipheriv } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { deriveCookieKey } from '@/cookie-import/chromium-crypto.js';
import type { CookieDb, CookieRow } from '@/cookie-import/cookie-db.js';
import { createBrowserDetector } from '@/detect.js';
import { createImportControl, type ImportControlDeps } from '@/import-control.js';
import { IMPORT_RUN, IMPORT_SOURCES } from '@/import-methods.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';

const HOME = '/Users/someone';
const CHROME_DATA = `${HOME}/Library/Application Support/Google/Chrome`;
const EDGE_DATA = `${HOME}/Library/Application Support/Microsoft Edge`;
const BROWSER = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PASSWORD = 'keychain-secret-value';
const NOW_MS = Date.UTC(2026, 11, 5);
/** 2030 年，按 1601 年起的微秒计。 */
const FUTURE_UTC = (Date.UTC(2030, 0, 1) / 1000 + 11_644_473_600) * 1_000_000;
const PAST_UTC = (Date.UTC(2020, 0, 1) / 1000 + 11_644_473_600) * 1_000_000;

function seal(value: string): Uint8Array {
  const cipher = createCipheriv(
    'aes-128-cbc',
    deriveCookieKey(Buffer.from(PASSWORD)),
    Buffer.alloc(16, 0x20),
  );
  return Buffer.concat([Buffer.from('v10'), cipher.update(value), cipher.final()]);
}

function row(overrides: Partial<CookieRow>): CookieRow {
  return {
    hostKey: '.a.test',
    name: 'sid',
    value: '',
    encryptedValue: seal('secret-session'),
    path: '/',
    expiresUtc: FUTURE_UTC,
    isSecure: true,
    isHttpOnly: true,
    sameSite: 1,
    topFrameSiteKey: '',
    ...overrides,
  };
}

const ROWS: CookieRow[] = [
  row({}),
  row({ hostKey: 'b.test', name: 'token', encryptedValue: seal('tok'), sameSite: 0 }),
  row({ hostKey: 'c.test', name: 'old', expiresUtc: PAST_UTC }),
  row({ hostKey: 'd.test', name: 'part', topFrameSiteKey: 'https://top.test' }),
  row({ hostKey: 'e.test', name: 'broken', encryptedValue: Buffer.from('v10garbage') }),
];

afterEach(() => {
  vi.restoreAllMocks();
});

function harness(options: { platform?: string; deps?: Partial<ImportControlDeps> } = {}) {
  const launcher = fakeLauncher();
  const readDb = vi.fn(async (): Promise<CookieDb> => ({ version: 23, rows: ROWS }));
  const readKeychain = vi.fn(async () => Buffer.from(PASSWORD));
  const control = createImportControl(
    {
      facts: () => ({
        platform: options.platform ?? 'darwin',
        homedir: HOME,
        isDirectory: (dir) => dir === CHROME_DATA || dir === EDGE_DATA,
      }),
      readDb,
      readKeychain,
      now: () => NOW_MS,
      ...options.deps,
    },
    {
      detector: createBrowserDetector({
        facts: () => ({
          platform: 'darwin',
          env: {},
          homedir: HOME,
          isExecutable: (file) => file === BROWSER,
        }),
      }),
      kernels: createKernelRegistry(),
      createKernel: () => createBrowserKernel({ launch: launcher.launch }),
    },
  );
  const context = {
    userId: 'u1',
    runtime: {
      layout: { user: (id: string) => ({ dataDir: (name: string) => `/data/${id}/${name}` }) },
      storage: { createDocStore: () => ({ read: async () => null }) },
    },
  } as unknown as PluginControlContext;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    control.handle(context, method, params) as Promise<Record<string, unknown>>;
  return { call, launcher, readDb, readKeychain };
}

describe('可导入的浏览器', () => {
  it('macOS 上列出有资料目录的 Chromium 系浏览器，只给标识与名字', async () => {
    const { call } = harness();
    expect(await call(IMPORT_SOURCES)).toEqual({
      sources: [
        { id: 'chrome', name: 'Google Chrome' },
        { id: 'edge', name: 'Microsoft Edge' },
      ],
    });
  });

  it.each(['win32', 'linux'])('%s 上不支持，答空列表', async (platform) => {
    expect(await harness({ platform }).call(IMPORT_SOURCES)).toEqual({ sources: [] });
  });
});

describe('导入', () => {
  it('解密后写进本插件的浏览器：跳过过期、分区与解不开的；答写进去的网站数', async () => {
    const { call, launcher, readDb, readKeychain } = harness();
    expect(await call(IMPORT_RUN, { source: 'chrome' })).toEqual({ imported: true, sites: 2 });
    expect(readDb).toHaveBeenCalledWith(CHROME_DATA, '/data/u1/browser-automation/import');
    expect(readKeychain).toHaveBeenCalledWith('Chrome Safe Storage', 'Chrome');
    expect(launcher.browser.cookies).toEqual([
      {
        name: 'sid',
        value: 'secret-session',
        domain: '.a.test',
        path: '/',
        expires: Date.UTC(2030, 0, 1) / 1000,
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      },
      expect.objectContaining({ name: 'token', value: 'tok', domain: 'b.test', sameSite: 'None' }),
    ]);
  });

  it('不覆盖本插件浏览器里已有的同一条 Cookie', async () => {
    const { call, launcher } = harness();
    await call(IMPORT_RUN, { source: 'chrome' });
    launcher.browser.cookies[0] = { ...launcher.browser.cookies[0]!, value: 'signed-in-here' };
    expect(await call(IMPORT_RUN, { source: 'chrome' })).toEqual({ imported: true, sites: 0 });
    expect(launcher.browser.cookies.map((one) => one.value)).toEqual(['signed-in-here', 'tok']);
  });

  it('个别 Cookie 不被浏览器接受时跳过它，其余照常写入', async () => {
    const { call, launcher, readDb } = harness();
    // 先导入一次空库，让本插件的浏览器起来，再设它不接受哪一条。
    readDb.mockResolvedValueOnce({ version: 23, rows: [] });
    expect(await call(IMPORT_RUN, { source: 'chrome' })).toEqual({ imported: true, sites: 0 });
    launcher.browser.rejectedCookieNames.add('token');
    expect(await call(IMPORT_RUN, { source: 'chrome' })).toEqual({ imported: true, sites: 1 });
    expect(launcher.browser.cookies.map((one) => one.name)).toEqual(['sid']);
  });

  it('不认识的标识不读任何东西；钥匙串拒绝、读库失败都答不成，不抛、不写日志', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const unknown = harness();
    expect(await unknown.call(IMPORT_RUN, { source: '/etc' })).toEqual({ imported: false });
    expect(unknown.readDb).not.toHaveBeenCalled();
    expect(unknown.readKeychain).not.toHaveBeenCalled();

    const denied = harness({
      deps: { readKeychain: async () => Promise.reject(new Error('KEYCHAIN_UNAVAILABLE')) },
    });
    expect(await denied.call(IMPORT_RUN, { source: 'chrome' })).toEqual({ imported: false });
    expect(denied.launcher.launches).toBe(0);

    const missing = harness({
      deps: { readDb: async () => Promise.reject(new Error('COOKIE_DB_NOT_FOUND')) },
    });
    expect(await missing.call(IMPORT_RUN, { source: 'edge' })).toEqual({ imported: false });
    expect(missing.readKeychain).not.toHaveBeenCalled();

    const ok = harness();
    await ok.call(IMPORT_RUN, { source: 'chrome' });
    for (const spy of logs) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it('钥匙串口令用完即清零', async () => {
    const handed: Buffer[] = [];
    const { call } = harness({
      deps: {
        readKeychain: async () => {
          const password = Buffer.from(PASSWORD);
          handed.push(password);
          return password;
        },
      },
    });
    await call(IMPORT_RUN, { source: 'chrome' });
    expect(handed).toHaveLength(1);
    expect(handed[0]!.every((byte) => byte === 0)).toBe(true);
  });
});
