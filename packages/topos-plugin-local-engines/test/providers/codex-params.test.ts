/**
 * Codex 的线程配置与常驻进程环境（`codex-params.ts`）。写法规则取自探针实测
 * （`research/spike-engines.md` §4.4）：每张表嵌套写、只出现一次，键里不带点号——带引号的点路径键
 * 会被悄悄接受却不生效。
 */
import { describe, expect, it } from 'vitest';

import type { ProviderTurn } from '@/ports.js';
import { codexEnvironment, codexThreadParams } from '@/providers/codex-params.js';
import { TOOL_BRIDGE_SERVER } from '@/providers/tool-bridge.js';

const ENDPOINT = { url: 'http://127.0.0.1:50123/segment', token: 'token-value' };

function turnOf(access: ProviderTurn['access']): ProviderTurn {
  return {
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
    },
    cwd: '/ws/a',
    prompt: 'go',
    ...(access === undefined ? {} : { access }),
    signal: new AbortController().signal,
    async emit() {},
  };
}

function configOf(access: ProviderTurn['access'], endpoint?: typeof ENDPOINT) {
  return codexThreadParams(turnOf(access), endpoint).config as Record<
    string,
    Record<string, unknown>
  >;
}

/** 配置里所有层级的键。 */
function keysOf(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

describe('线程配置', () => {
  it('三张表都是嵌套对象，各出现一次，键里不含点号', () => {
    const config = configOf(
      { level: 'workspace-write', allowNetwork: true, extraDirs: ['/extra'] },
      ENDPOINT,
    );
    expect(Object.keys(config).sort()).toEqual([
      'mcp_servers',
      'plugins',
      'sandbox_workspace_write',
    ]);
    for (const table of Object.values(config)) {
      expect(typeof table).toBe('object');
    }
    expect(keysOf(config).filter((key) => key.includes('.'))).toEqual([]);
    expect(config.sandbox_workspace_write).toEqual({
      writable_roots: ['/extra'],
      network_access: true,
    });
  });

  it('工具服务条目：地址、令牌头、整个服务免征询、调用超时', () => {
    const config = configOf({ level: 'read-only' }, ENDPOINT);
    expect(Object.keys(config.mcp_servers!)).toEqual([TOOL_BRIDGE_SERVER]);
    const entry = config.mcp_servers![TOOL_BRIDGE_SERVER] as Record<string, unknown>;
    expect(entry).toMatchObject({
      url: ENDPOINT.url,
      http_headers: { authorization: `Bearer ${ENDPOINT.token}` },
      default_tools_approval_mode: 'approve',
    });
    expect(entry.tool_timeout_sec).toBeGreaterThanOrEqual(300);
    expect(Object.keys(entry).sort()).toEqual([
      'default_tools_approval_mode',
      'http_headers',
      'tool_timeout_sec',
      'url',
    ]);
  });

  it.each([
    [{ level: 'read-only' as const }],
    [{ level: 'workspace-write' as const }],
    [{ level: 'full' as const }],
    [undefined],
  ])('引擎自带的电脑操作无条件关：%j', (access) => {
    for (const endpoint of [undefined, ENDPOINT]) {
      expect(configOf(access, endpoint).plugins).toEqual({
        'unified-computer-use@openai-bundled': { enabled: false },
      });
    }
  });

  it('没有工具服务的一轮：不含服务表，仍含插件表', () => {
    const config = configOf({ level: 'workspace-write' });
    expect(Object.keys(config)).toEqual(['plugins']);
  });

  it('不下发别的服务条目，也不下发任何功能开关', () => {
    const config = configOf({ level: 'workspace-write' }, ENDPOINT);
    expect(keysOf(config)).not.toContain('node_repl');
    expect(keysOf(config).filter((key) => key.startsWith('features'))).toEqual([]);
  });
});

describe('常驻进程的环境', () => {
  it('大小写两个免代理键都含本机回环地址', () => {
    const env = codexEnvironment({ PATH: '/bin' });
    expect(env.NO_PROXY).toBe('127.0.0.1,localhost');
    expect(env.no_proxy).toBe('127.0.0.1,localhost');
    expect(env.PATH).toBe('/bin');
  });

  it('用户已有的值保留，在其后追加', () => {
    const env = codexEnvironment({ NO_PROXY: 'corp.internal', no_proxy: '10.0.0.0/8' });
    expect(env.NO_PROXY).toBe('corp.internal,127.0.0.1,localhost');
    expect(env.no_proxy).toBe('10.0.0.0/8,127.0.0.1,localhost');
  });

  it('用户只设了其中一个：另一个沿用它，不丢用户的免代理清单', () => {
    expect(codexEnvironment({ NO_PROXY: 'corp.internal' }).no_proxy).toBe(
      'corp.internal,127.0.0.1,localhost',
    );
    expect(codexEnvironment({ no_proxy: 'corp.internal' }).NO_PROXY).toBe(
      'corp.internal,127.0.0.1,localhost',
    );
  });

  it('已经含本机回环地址的不重复追加', () => {
    const env = codexEnvironment({ NO_PROXY: 'localhost, 127.0.0.1 ,corp.internal' });
    expect(env.NO_PROXY).toBe('localhost, 127.0.0.1 ,corp.internal');
  });

  it('仍然去掉不该继承的变量', () => {
    const env = codexEnvironment({ OPENAI_API_KEY: 'k', GIT_DIR: '/x', HOME: '/home/u' });
    expect(Object.keys(env).sort()).toEqual(['HOME', 'NO_PROXY', 'no_proxy']);
  });
});
