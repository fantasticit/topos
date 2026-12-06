/**
 * 列模型的 control 从真实入口接通：检查服务启动后，宿主按清单 `sessionEngines[].models` 调本插件，
 * 进程只走检查请求（主目录、不联网），参数必须落在清单为它声明的前缀里。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  DuplexProcess,
  PluginBackgroundServiceContext,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import {
  DEFAULT_PERMISSION_METHOD,
  LOCAL_ENGINES_CATALOG_METHOD,
  defaultPermissionControl,
  localEnginesCatalogControl,
} from '@/catalog-control.js';
import { EXTERNAL_ENGINES } from '@/engine/engines.js';
import { createExternalProfileCheckContributions } from '@/node/profile-check-control.js';

function memoryDocs(): DocStore {
  const values = new Map<string, string>();
  return {
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
    runExclusive: async (_key, task) => task(),
  };
}

function claudeProcess(options: PluginProcessLaunch): DuplexProcess {
  let exit!: (value: { code: number }) => void;
  const exited = new Promise<{ code: number }>((resolve) => {
    exit = resolve;
  });
  return {
    exited,
    async write(text) {
      const message = JSON.parse(text);
      options.stdout(
        new TextEncoder().encode(
          `${JSON.stringify({
            type: 'control_response',
            response: {
              subtype: 'success',
              request_id: message.request_id,
              response: { models: [{ value: 'sonnet', displayName: 'Sonnet' }] },
            },
          })}\n`,
        ),
      );
    },
    end() {},
    async stop() {
      exit({ code: 0 });
    },
  };
}

interface Permissions {
  readonly args: {
    readonly fixedPrefixes: readonly (readonly string[])[];
    readonly allowTrailing: boolean;
    readonly maxCount: number;
    readonly maxBytes: number;
  };
  readonly cwd: { readonly kinds: readonly string[] };
  readonly network: boolean;
}

async function checkPermissions(executableId: string): Promise<Permissions> {
  const manifest = JSON.parse(await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8'))
    .toposPlugin as {
    readonly runtime: {
      readonly nativeCapabilities: readonly {
        readonly requestId: string;
        readonly executables: readonly { readonly id: string; readonly permissions: Permissions }[];
      }[];
    };
  };
  const request = manifest.runtime.nativeCapabilities.find(
    (one) => one.requestId === 'local-engines-check',
  );
  const executable = request?.executables.find((one) => one.id === executableId);
  if (executable === undefined) {
    throw new Error(`清单缺少 ${executableId} 的检查权限`);
  }
  return executable.permissions;
}

/** 与平台 `process-policy-broker.ts` 的 `argsAllowed` 同一判据。 */
function argsAllowed(args: readonly string[], policy: Permissions['args']): boolean {
  const bytes = args.reduce((total, value) => total + Buffer.byteLength(value), 0);
  return (
    args.length <= policy.maxCount &&
    bytes <= policy.maxBytes &&
    policy.fixedPrefixes.some(
      (prefix) =>
        (policy.allowTrailing || prefix.length === args.length) &&
        prefix.every((part, index) => args[index] === part),
    )
  );
}

describe('列模型 control', () => {
  it('Claude Code：经检查请求在主目录启动，参数落在清单前缀内，返回带来源的行', async () => {
    const launches: PluginProcessLaunch[] = [];
    const contributions = createExternalProfileCheckContributions();
    const context: PluginBackgroundServiceContext = {
      home: '/tmp/topos-engine-models',
      environment: { PATH: '/usr/bin' },
      runtime: { docs: memoryDocs() } as NonNullable<PluginBackgroundServiceContext['runtime']>,
      processes: {
        async launch(options) {
          launches.push(options);
          return claudeProcess(options);
        },
      },
    };
    const handle = await contributions.background.start(context);
    try {
      const result = (await contributions.control.handle(
        { home: '/tmp' },
        'local-engines.engines.claude.models',
        // 宿主 P1-b 的入参：`{ workspaceId?, engineId }`。
        { workspaceId: 'w', engineId: 'claude-cli' },
      )) as { models: { ref: string; sourceId: string }[] };
      expect(result.models).toEqual([
        expect.objectContaining({ ref: 'claude-cli:sonnet', sourceId: 'anthropic' }),
      ]);
      const launch = launches[0] as PluginProcessLaunch;
      expect(launch).toMatchObject({
        requestId: 'local-engines-check',
        executableId: 'claude',
        cwdKind: 'user-home',
        network: false,
      });
      const permissions = await checkPermissions('claude');
      expect(argsAllowed(launch.args, permissions.args)).toBe(true);
      expect(permissions.cwd.kinds).toEqual(['user-home']);
      // 方法与引擎标识对不上：拒绝，不把一家的行当成另一家的。
      await expect(
        contributions.control.handle({ home: '/tmp' }, 'local-engines.engines.claude.models', {
          engineId: 'codex',
        }),
      ).rejects.toThrow();
      expect(launches).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });

  it('新任务的默认权限：设置后经目录读回，列出的行带上它（只在该行可用档内）', async () => {
    const docs = memoryDocs();
    const contributions = createExternalProfileCheckContributions();
    const context: PluginBackgroundServiceContext = {
      home: '/tmp/topos-engine-models',
      environment: { PATH: '/usr/bin' },
      runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
      processes: { launch: async (options) => claudeProcess(options) },
    };
    const control = { runtime: { docs } } as never;
    const handle = await contributions.background.start(context);
    const rows = async () =>
      (
        (await contributions.control.handle(
          { home: '/tmp' },
          'local-engines.engines.claude.models',
          { engineId: 'claude-cli' },
        )) as { models: { defaultPermission?: string }[] }
      ).models.map((row) => row.defaultPermission);
    try {
      const untouched = [
        (await localEnginesCatalogControl.handle(control, LOCAL_ENGINES_CATALOG_METHOD, {})) as {
          defaultPermission?: string;
        },
        await rows(),
      ] as const;
      await defaultPermissionControl.handle(control, DEFAULT_PERMISSION_METHOD, {
        level: 'full',
      });
      const fullRows = await rows();
      // Claude Code 没有「只读」：设成只读时它的行不带默认档，由平台按缺省档走。
      await defaultPermissionControl.handle(control, DEFAULT_PERMISSION_METHOD, {
        level: 'read-only',
      });
      const catalog = (await localEnginesCatalogControl.handle(
        control,
        LOCAL_ENGINES_CATALOG_METHOD,
        {},
      )) as { defaultPermission?: string };
      expect([
        untouched[0].defaultPermission,
        untouched[1],
        fullRows,
        await rows(),
        catalog.defaultPermission,
      ]).toEqual([undefined, [undefined], ['full'], [undefined], 'read-only']);
      await expect(
        defaultPermissionControl.handle(control, DEFAULT_PERMISSION_METHOD, { level: 'bogus' }),
      ).rejects.toThrow();
    } finally {
      await handle.close();
    }
  });

  it('两款引擎的列模型方法都由检查 control 持有', () => {
    const contributions = createExternalProfileCheckContributions();
    for (const engine of EXTERNAL_ENGINES) {
      expect(contributions.methods).toContain(engine.models);
    }
  });

  it('Codex 的 app-server 也在检查请求的前缀里（不尾随）', async () => {
    const permissions = await checkPermissions('codex');
    expect(argsAllowed(['app-server'], permissions.args)).toBe(true);
  });
});
