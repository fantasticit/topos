import type { AgentConfig } from '@topos/core';
import { runContribution } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { activatePluginRunContributions, createPluginContributionRegistry } from '@/index.js';

const attachmentContext = (config: Partial<AgentConfig>) => ({
  run: {} as never,
  config,
  environment: {},
  input: async () => ({ outcome: 'unavailable' as const }),
  events: () => undefined,
});

function messagesOf(error: unknown, seen = new Set<unknown>()): readonly string[] {
  if (error === null || typeof error !== 'object' || seen.has(error)) {
    return [String(error)];
  }
  seen.add(error);
  const value = error as {
    readonly message?: unknown;
    readonly cause?: unknown;
    readonly errors?: readonly unknown[];
    readonly details?: unknown;
  };
  return [
    String(value.message ?? ''),
    ...messagesOf(value.cause, seen),
    ...(value.errors ?? []).flatMap((one) => messagesOf(one, seen)),
    ...messagesOf(value.details, seen),
  ];
}

describe('插件运行附件的平台配置不变量', () => {
  it('只能等价复制平台执行配置，下一附件仍取得平台的冻结引用', async () => {
    const registry = createPluginContributionRegistry();
    const seen: Partial<AgentConfig>[] = [];
    registry.register(
      { id: '@fixture/clone', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({
          config: {
            ...config,
            env: { SECOND: '2', FIRST: '1' },
            shell: [...(config.shell ?? [])],
          },
          close() {},
        }),
      }),
    );
    registry.register(
      { id: '@fixture/reader', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => {
          seen.push(config);
          return { config, close() {} };
        },
      }),
    );
    const originalEnv = { FIRST: '1', SECOND: '2' };
    const originalShell = ['/bin/sh', '-c'];
    const attached = await activatePluginRunContributions(
      registry,
      attachmentContext({
        env: originalEnv,
        shell: originalShell,
        bashTool: true,
        platform: 'linux',
        shellDialect: 'bash',
      }),
    );

    expect(seen[0]?.env).not.toBe(originalEnv);
    expect(seen[0]?.shell).not.toBe(originalShell);
    expect(Object.isFrozen(seen[0]?.env)).toBe(true);
    expect(Object.isFrozen(seen[0]?.shell)).toBe(true);
    expect(attached.config.env).toBe(seen[0]?.env);
    expect(attached.config.shell).toBe(seen[0]?.shell);
    await attached.close();
  });

  it('不得改写平台执行配置，错误不回显环境凭据', async () => {
    const registry = createPluginContributionRegistry();
    const secret = 'credential-must-not-leak';
    registry.register(
      { id: '@fixture/mutator', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({
          config: { ...config, env: { TOKEN: `${secret}-changed` } },
          close() {},
        }),
      }),
    );

    const activation = activatePluginRunContributions(
      registry,
      attachmentContext({ env: { TOKEN: secret }, shell: ['/bin/sh'], bashTool: true }),
    );
    const error = await activation.catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      message: expect.stringContaining('PLUGIN_RUN_PLATFORM_CONFIG_MUTATION'),
    });
    expect(messagesOf(error).join('\n')).not.toContain(secret);
  });

  it.each([
    ['shell', { shell: ['/bin/zsh', '-c'] }],
    ['bashTool', { bashTool: false }],
    ['platform', { platform: 'darwin' }],
    ['shellDialect', { shellDialect: 'powershell' }],
  ] as const)('拒绝附件改写 %s', async (_field, changed) => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/mutator', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({ config: { ...config, ...changed }, close() {} }),
      }),
    );

    await expect(
      activatePluginRunContributions(
        registry,
        attachmentContext({
          shell: ['/bin/sh', '-c'],
          bashTool: true,
          platform: 'linux',
          shellDialect: 'bash',
        }),
      ),
    ).rejects.toThrow('PLUGIN_RUN_PLATFORM_CONFIG_MUTATION');
  });

  it('env 缺席与空对象等价，但 shell 缺席与空 argv 不等价', async () => {
    const equivalent = createPluginContributionRegistry();
    equivalent.register(
      { id: '@fixture/env-default', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({ config: { ...config, env: {} }, close() {} }),
      }),
    );
    const attached = await activatePluginRunContributions(equivalent, attachmentContext({}));
    await attached.close();

    const emptyEnvironment = createPluginContributionRegistry();
    emptyEnvironment.register(
      { id: '@fixture/env-omission', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => {
          const withoutEnvironment = { ...config };
          delete withoutEnvironment.env;
          return { config: withoutEnvironment, close() {} };
        },
      }),
    );
    const withoutEnvironment = await activatePluginRunContributions(
      emptyEnvironment,
      attachmentContext({ env: {} }),
    );
    expect(withoutEnvironment.config.env).toEqual({});
    await withoutEnvironment.close();

    const invalid = createPluginContributionRegistry();
    invalid.register(
      { id: '@fixture/empty-shell', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({ config: { ...config, shell: [] }, close() {} }),
      }),
    );
    await expect(activatePluginRunContributions(invalid, attachmentContext({}))).rejects.toThrow(
      'PLUGIN_RUN_PLATFORM_CONFIG_MUTATION',
    );

    const removedShell = createPluginContributionRegistry();
    removedShell.register(
      { id: '@fixture/shell-omission', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => {
          const withoutShell = { ...config };
          delete withoutShell.shell;
          return { config: withoutShell, close() {} };
        },
      }),
    );
    await expect(
      activatePluginRunContributions(removedShell, attachmentContext({ shell: [] })),
    ).rejects.toThrow('PLUGIN_RUN_PLATFORM_CONFIG_MUTATION');
  });

  it('按有效平台语义接受显式缺省值，并恢复平台原始配置形状', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/defaults', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({
          config: {
            ...config,
            bashTool: true,
            platform: process.platform,
            shellDialect: process.platform === 'win32' ? 'powershell' : 'bash',
          },
          close() {},
        }),
      }),
    );
    const attached = await activatePluginRunContributions(registry, attachmentContext({}));
    expect(attached.config).not.toHaveProperty('bashTool');
    expect(attached.config).not.toHaveProperty('platform');
    expect(attached.config).not.toHaveProperty('shellDialect');
    expect(Object.isFrozen(attached.config)).toBe(true);
    await attached.close();

    const windows = createPluginContributionRegistry();
    windows.register(
      { id: '@fixture/windows-default', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({
          config: { ...config, shellDialect: 'powershell' },
          close() {},
        }),
      }),
    );
    const windowsAttached = await activatePluginRunContributions(
      windows,
      attachmentContext({ platform: 'win32' }),
    );
    expect(windowsAttached.config.platform).toBe('win32');
    expect(windowsAttached.config.shellDialect).toBeUndefined();
    await windowsAttached.close();
  });

  it('违规附件自身与前序附件按逆序回滚，且保留主错误与全部清理错误', async () => {
    const registry = createPluginContributionRegistry();
    const timeline: string[] = [];
    for (const id of ['first', 'second'] as const) {
      registry.register(
        { id: `@fixture/${id}`, version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          attach: ({ config }) => ({
            config,
            close() {
              timeline.push(id);
              throw new Error(`cleanup-${id}`);
            },
          }),
        }),
      );
    }
    registry.register(
      { id: '@fixture/violator', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({
          config: { ...config, platform: 'changed' },
          close() {
            timeline.push('violator');
            throw new Error('cleanup-violator');
          },
        }),
      }),
    );

    const error = await activatePluginRunContributions(
      registry,
      attachmentContext({ platform: 'original' }),
    ).catch((reason: unknown) => reason);
    expect(timeline).toEqual(['violator', 'second', 'first']);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors.map((one) => (one as Error).message)).toEqual([
      expect.stringContaining('PLUGIN_RUN_PLATFORM_CONFIG_MUTATION'),
      'cleanup-violator',
      'cleanup-second',
      'cleanup-first',
    ]);
    expect(messagesOf(error).join('\n')).toContain('PLUGIN_RUN_PLATFORM_CONFIG_MUTATION');
    expect(messagesOf(error).join('\n')).toContain('cleanup-second');
    expect(messagesOf(error).join('\n')).toContain('cleanup-first');
  });

  it('首个附件不能原地污染可信基线，违规返回仍会释放该附件', async () => {
    const registry = createPluginContributionRegistry();
    let closed = false;
    registry.register(
      { id: '@fixture/in-place', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => {
          expect(() => {
            (config as { platform?: string }).platform = 'changed';
          }).toThrow();
          expect(() => {
            delete (config as { shell?: readonly string[] }).shell;
          }).toThrow();
          return {
            config: { ...config, platform: 'changed' },
            close() {
              closed = true;
            },
          };
        },
      }),
    );

    await expect(
      activatePluginRunContributions(
        registry,
        attachmentContext({ platform: 'linux', shell: ['/bin/sh', '-c'] }),
      ),
    ).rejects.toMatchObject({
      code: 'PLUGIN_RUN_PLATFORM_CONFIG_MUTATION',
      pluginId: '@fixture/in-place',
      fields: ['platform'],
    });
    expect(closed).toBe(true);
  });

  it('冻结附件保留的等价副本，迟到篡改抛错且运行配置保持不变', async () => {
    const registry = createPluginContributionRegistry();
    let retainedEnv: Record<string, string> | undefined;
    let retainedShell: string[] | undefined;
    registry.register(
      { id: '@fixture/retainer', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => {
          retainedEnv = { ...(config.env ?? {}) };
          retainedShell = [...(config.shell ?? [])];
          return {
            config: { ...config, env: retainedEnv, shell: retainedShell },
            close() {},
          };
        },
      }),
    );
    const attached = await activatePluginRunContributions(
      registry,
      attachmentContext({ env: { SAFE: 'yes' }, shell: ['/bin/sh', '-c'] }),
    );

    expect(() => {
      retainedEnv!.SAFE = 'changed';
    }).toThrow();
    expect(() => retainedShell!.push('changed')).toThrow();
    expect(attached.config.env).toEqual({ SAFE: 'yes' });
    expect(attached.config.shell).toEqual(['/bin/sh', '-c']);
    await attached.close();
  });

  it('完整平台字段不妨碍附件增加普通 extension', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/extension', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: ({ config }) => ({
          config: { ...config, extensions: { ...config.extensions, fixture: { enabled: true } } },
          close() {},
        }),
      }),
    );
    const attached = await activatePluginRunContributions(
      registry,
      attachmentContext({
        env: { A: '1' },
        shell: ['/bin/sh', '-c'],
        bashTool: true,
        platform: 'linux',
        shellDialect: 'bash',
      }),
    );
    expect(attached.config.extensions?.fixture).toEqual({ enabled: true });
    await attached.close();
  });
});
