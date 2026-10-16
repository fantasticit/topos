/**
 * 系统代理：解析两个平台的样本输出、来源优先级、例外表与「只有 PAC」。
 *
 * 子进程一律经注入的 runner，给的是样本输出，不起真进程、不出网。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { webSettingsOf } from '@/config';
import { fetchPage } from '@/fetch';
import { proxyFor } from '@/route';
import { createWebRunContribution } from '@/runtime';
import {
  cachedSystemProxy,
  parseRegQueryProxy,
  parseScutilProxy,
  readSystemProxy,
  resetSystemProxyCache,
  SYSTEM_PROXY_TTL_MS,
  type CommandRunner,
} from '@/system-proxy';
import { WEB_NAMESPACE, WebError } from '@/types';
import { PAC_ONLY_NOTE } from '@/validate';

import type { PluginRunContext } from '@topos/plugin-node-api';

afterEach(() => {
  resetSystemProxyCache();
});

const SCUTIL = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : Internal.Test
  }
  FTPPassive : 1
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 0
}
`;

const SCUTIL_PAC_ONLY = `<dictionary> {
  HTTPEnable : 0
  HTTPSEnable : 0
  ProxyAutoConfigEnable : 1
  ProxyAutoConfigURLString : http://127.0.0.1:8090/proxy.pac
}
`;

const REG = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:7892
    ProxyOverride    REG_SZ    localhost;*.corp.test;<local>
`;

const REG_PAC_ONLY = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x0
    AutoConfigURL    REG_SZ    http://127.0.0.1:8090/proxy.pac
`;

function runnerOf(output: string, calls: string[] = []): CommandRunner {
  return async (command, args) => {
    calls.push([command, ...args].join(' '));
    return output;
  };
}

describe('解析系统设置', () => {
  it('macOS：HTTP 与 HTTPS 各自的地址，例外表转小写', () => {
    expect(parseScutilProxy(SCUTIL)).toEqual({
      kind: 'proxy',
      settings: {
        httpProxy: 'http://127.0.0.1:7890',
        httpsProxy: 'http://127.0.0.1:7891',
        noProxy: ['*.local', 'internal.test'],
      },
    });
  });

  it('macOS：开关关着的那一项不算；只有 PAC 时报 pac；什么都没有报 none', () => {
    const httpOnly = parseScutilProxy(SCUTIL.replace('HTTPSEnable : 1', 'HTTPSEnable : 0'));

    expect(httpOnly).toMatchObject({ settings: { httpsProxy: undefined } });
    expect(parseScutilProxy(SCUTIL_PAC_ONLY)).toEqual({ kind: 'pac' });
    expect(parseScutilProxy('<dictionary> {\n  HTTPEnable : 0\n}\n')).toEqual({ kind: 'none' });
  });

  it('Windows：按协议拆开的 ProxyServer；ProxyOverride 去掉 <local>', () => {
    expect(parseRegQueryProxy(REG)).toEqual({
      kind: 'proxy',
      settings: {
        httpProxy: 'http://127.0.0.1:7890',
        httpsProxy: 'http://127.0.0.1:7891',
        noProxy: ['localhost', '*.corp.test'],
      },
    });
  });

  it('Windows：单个 host:port 两个协议共用；ProxyEnable=0 时只看有没有 PAC', () => {
    const shared = parseRegQueryProxy(
      REG.replace(/ProxyServer.*$/mu, 'ProxyServer    REG_SZ    127.0.0.1:7890'),
    );

    expect(shared).toMatchObject({
      settings: { httpProxy: 'http://127.0.0.1:7890', httpsProxy: 'http://127.0.0.1:7890' },
    });
    expect(parseRegQueryProxy(REG_PAC_ONLY)).toEqual({ kind: 'pac' });
    expect(parseRegQueryProxy(REG.replace('0x1', '0x0'))).toEqual({ kind: 'none' });
  });

  it('按平台选命令；Linux 不读；命令失败按没有代理', async () => {
    const calls: string[] = [];

    await readSystemProxy('darwin', runnerOf(SCUTIL, calls));
    await readSystemProxy('win32', runnerOf(REG, calls));
    expect(await readSystemProxy('linux', runnerOf(SCUTIL, calls))).toEqual({ kind: 'none' });
    const failing: CommandRunner = async () => {
      throw new Error('ENOENT');
    };
    expect(await readSystemProxy('darwin', failing)).toEqual({ kind: 'none' });

    expect(calls).toEqual([
      'scutil --proxy',
      'reg query HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    ]);
  });

  it('进程内缓存：有效期内不再起子进程，过期后重读', async () => {
    const calls: string[] = [];
    let now = 1_000;

    await cachedSystemProxy('darwin', runnerOf(SCUTIL, calls), () => now);
    now += SYSTEM_PROXY_TTL_MS - 1;
    await cachedSystemProxy('darwin', runnerOf(SCUTIL, calls), () => now);
    now += 2;
    await cachedSystemProxy('darwin', runnerOf(SCUTIL, calls), () => now);

    expect(calls).toHaveLength(2);
  });
});

describe('来源优先级：插件配置 > 环境变量 > 系统设置', () => {
  const system = parseScutilProxy(SCUTIL);
  const env = { HTTPS_PROXY: 'http://127.0.0.1:9000' };

  it('三者都有时取插件配置；没有配置取环境变量；都没有才用系统设置', () => {
    const configured = webSettingsOf({ proxy: 'http://127.0.0.1:8000' }, env, system);
    const fromEnv = webSettingsOf({}, env, system);
    const fromSystem = webSettingsOf({}, {}, system);

    expect([configured.proxySource, configured.proxy.httpsProxy]).toEqual([
      'config',
      'http://127.0.0.1:8000',
    ]);
    expect([fromEnv.proxySource, fromEnv.proxy.httpsProxy]).toEqual([
      'env',
      'http://127.0.0.1:9000',
    ]);
    expect([fromSystem.proxySource, fromSystem.proxy.httpsProxy]).toEqual([
      'system',
      'http://127.0.0.1:7891',
    ]);
  });

  it('插件配置的对象写法带自己的例外表；系统例外表照样生效', () => {
    const configured = webSettingsOf(
      { proxy: { url: 'http://127.0.0.1:8000', noProxy: ['Docs.Test'] } },
      {},
    );
    const fromSystem = webSettingsOf({}, {}, system);

    expect(proxyFor(new URL('https://docs.test/'), configured.proxy)).toBeUndefined();
    expect(proxyFor(new URL('https://a.local/'), fromSystem.proxy)).toBeUndefined();
    expect(proxyFor(new URL('https://internal.test/'), fromSystem.proxy)).toBeUndefined();
    expect(proxyFor(new URL('https://far.test/'), fromSystem.proxy)).toBe('http://127.0.0.1:7891');
  });

  it('只有 PAC：不走代理、标 pacOnly', () => {
    const settings = webSettingsOf({}, {}, { kind: 'pac' });

    expect([settings.proxySource, settings.pacOnly]).toEqual(['none', true]);
  });

  it('运行贡献：配置或环境给了代理就不起子进程；都没给才读系统设置', async () => {
    const calls: string[] = [];
    const contribution = createWebRunContribution({
      platform: 'darwin',
      runner: runnerOf(SCUTIL, calls),
    });
    const contextWith = (environment: Record<string, string>) =>
      ({
        workspace: { process: { docs: { read: async () => null } } },
        environment,
      }) as unknown as PluginRunContext;

    const withEnv = await contribution.materialize(contextWith(env));
    const without = await contribution.materialize(contextWith({}));

    expect(withEnv.extensions?.[WEB_NAMESPACE]).toMatchObject({ proxySource: 'env' });
    expect(without.extensions?.[WEB_NAMESPACE]).toMatchObject({ proxySource: 'system' });
    expect(calls).toEqual(['scutil --proxy']);
  });
});

describe('只有 PAC 时的报错', () => {
  it('fake-ip 被拒时，报错指向填写代理地址而不是开关', async () => {
    const failure = await fetchPage('http://www.site.test/', new AbortController().signal, {
      proxy: { noProxy: [] },
      lookup: async () => [{ address: '198.18.0.9', family: 4 }],
      allowFakeIp: false,
      pacOnly: true,
    }).catch((error: unknown) => error);

    expect((failure as WebError).code).toBe('WEB_BLOCKED_URL');
    expect((failure as WebError).message.endsWith(PAC_ONLY_NOTE)).toBe(true);
  });
});
