import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRegistrar } from '@topos/plugin-node-api';

import { EXTERNAL_ENGINES } from '@/engine/engines.js';
import { LOCAL_ENGINES_CHECK_REQUEST } from '@/node/profile-check-control.js';
import { LOCAL_ENGINES_LOGIN_REQUEST, LOGIN_ARGS } from '@/node/engine-login.js';
import plugin from '@/plugin.js';

async function manifestText(): Promise<string> {
  return readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
}

describe('本机编程助手插件清单', () => {
  it('只声明检查与登录两个进程请求（执行走用户运行时的进程口，宿主不按请求核对），各只含两款本机程序', async () => {
    const manifest = JSON.parse(await manifestText()).toposPlugin as {
      readonly runtime: {
        readonly nativeCapabilities: readonly {
          readonly requestId: string;
          readonly executables: readonly {
            readonly id: string;
            readonly binding?: string;
            readonly permissions: {
              readonly network: boolean;
              readonly args: { readonly fixedPrefixes: readonly (readonly string[])[] };
            };
          }[];
        }[];
      };
    };
    const requests = manifest.runtime.nativeCapabilities;
    expect(requests.map((request) => request.requestId)).toEqual([
      LOCAL_ENGINES_CHECK_REQUEST,
      LOCAL_ENGINES_LOGIN_REQUEST,
    ]);
    // 登录请求的参数与代跑时用的逐字一致；只有登录请求联网。
    const login = requests[1]!;
    for (const executable of login.executables) {
      expect(executable.permissions.network).toBe(true);
      expect(executable.permissions.args.fixedPrefixes).toEqual([
        LOGIN_ARGS[executable.id as 'codex' | 'claude'],
      ]);
    }
    expect(requests[0]!.executables.every((one) => !one.permissions.network)).toBe(true);
    for (const request of requests) {
      expect(request.executables.map((executable) => executable.id)).toEqual(['codex', 'claude']);
      // 两款程序都会自动更新：按启动入口授权，程序或应用更新后不失效。
      expect(request.executables.map((executable) => executable.binding)).toEqual([
        'entry',
        'entry',
      ]);
    }
  });

  it('清单经平台解析通过；两款引擎的显示名、品牌图标、列模型与额度方法、档位上限与引擎表一致', async () => {
    // 走平台的清单解析：brandIcon 必须命中 brandIcons，models / quota 必须已登记在 controls。
    const text = await manifestText();
    const parsed = parseToposPluginManifest(text);
    expect(JSON.parse(text).toposPlugin.protocol).toBe('1.18');
    // 会话工具访问（协议 1.16 起）：不声明的话平台不给引擎会话工具端口，引擎轮次就没有会话工具。
    expect(parsed.declares.sessionToolAccess).toBe(true);
    expect(parsed.declares.sessionEngines).toEqual(
      EXTERNAL_ENGINES.map((engine) => ({
        id: engine.id,
        title: engine.title,
        brandIcon: engine.brandIcon,
        models: engine.models,
        ...(engine.quota === undefined ? {} : { quota: engine.quota }),
        permissionLevels: engine.permissionLevels,
      })),
    );
    expect(parsed.declares.brandIcons?.map(({ id }) => id)).toEqual(['claude', 'codex']);
  });

  it('入口注册的贡献与清单声明逐项对上，没有未声明的注册，也没有声明了却不注册的', async () => {
    const text = await manifestText();
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly controls: readonly string[];
        readonly lifecycles: readonly { readonly id: string }[];
        readonly backgroundServices: readonly { readonly id: string }[];
        readonly sessionInputs: readonly { readonly id: string }[];
        readonly sessionProjections: readonly { readonly id: string }[];
        readonly inputTransforms: readonly { readonly id: string }[];
        readonly topics: readonly string[];
        readonly surfaces: readonly { readonly id: string; readonly entry: string }[];
        readonly consumedSlots: readonly unknown[];
      };
    };
    const register = vi.fn();
    await plugin.activate({ register, manifest } as unknown as PluginRegistrar);
    const registered = (kind: string) =>
      register.mock.calls.filter(([one]) => one === kind).map(([, id]) => id as string);

    expect(new Set(register.mock.calls.map(([kind]) => kind as string))).toEqual(
      new Set([
        'lifecycle',
        'session-input',
        'session-projection',
        'input-transform',
        'background-service',
        'control',
        'topic',
        'surface',
      ]),
    );
    expect(registered('topic')).toEqual(manifest.declares.topics);
    const surfaces = manifest.declares.surfaces;
    expect(registered('surface')).toEqual(surfaces.map(({ id }) => id));
    // 每块界面注册的入口就是清单声明的那个产物。
    for (const [kind, id, contribution] of register.mock.calls) {
      if (kind === 'surface') {
        expect((contribution as { entry: string }).entry).toBe(
          surfaces.find((one) => one.id === id)?.entry,
        );
      }
    }
    expect([...registered('control')].sort()).toEqual([...manifest.declares.controls].sort());
    expect(registered('lifecycle')).toEqual(manifest.declares.lifecycles.map(({ id }) => id));
    expect(registered('background-service')).toEqual(
      manifest.declares.backgroundServices.map(({ id }) => id),
    );
    expect(registered('session-input')).toEqual(
      manifest.declares.sessionInputs.map(({ id }) => id),
    );
    expect(registered('session-projection')).toEqual(
      manifest.declares.sessionProjections.map(({ id }) => id),
    );
    expect(registered('input-transform')).toEqual(
      manifest.declares.inputTransforms.map(({ id }) => id),
    );
    expect(manifest.declares.consumedSlots).toEqual([]);
  });
});
