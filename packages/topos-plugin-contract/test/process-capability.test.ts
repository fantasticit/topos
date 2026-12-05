import { describe, expect, it } from 'vitest';

import {
  PluginManifestError,
  PROCESS_ENTRY_BINDING_MIN_PROTOCOL,
  parseToposPluginManifest,
} from '@/index.js';

const permissions = {
  args: {
    fixedPrefixes: [['--stdio'], ['--profile', 'default']],
    allowTrailing: false,
    maxCount: 4,
    maxBytes: 1024,
  },
  env: {
    inheritKeys: ['PATH'],
    literalKeys: ['LANG'],
    secretSlots: ['access-token'],
  },
  cwd: { kinds: ['workspace', 'plugin-data'] },
  network: false,
  gui: false,
  signals: ['terminate', 'interrupt'],
  readyDeadlineMs: 5_000,
  health: 'process',
  restart: { maxAttempts: 2, windowMs: 60_000 },
} as const;

function packageJson(nativeCapabilities?: readonly unknown[], protocol = '1.0'): string {
  return JSON.stringify({
    name: '@fixture/process-owner',
    version: '1.0.0',
    toposPlugin: {
      protocol,
      runtime: {
        entry: 'dist/plugin.js',
        ...(nativeCapabilities === undefined ? {} : { nativeCapabilities }),
      },
      capability: {
        key: 'process-owner',
        title: '进程能力夹具',
        description: '验证原生进程能力声明。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  });
}

function processRequest(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    id: 'process',
    version: 1,
    requestId: 'worker',
    executables: [
      {
        id: 'packaged-worker',
        source: 'packaged',
        path: 'bin/worker',
        sha256: `sha256:${'a'.repeat(64)}`,
        permissions,
      },
      {
        id: 'system-worker',
        source: 'system',
        commandNames: ['node'],
        permissions,
      },
    ],
    ...overrides,
  };
}

describe('process capability 清单声明', () => {
  it('解析并深冻结严格版本化的 packaged/system 请求', () => {
    const request = processRequest();
    const parsed = parseToposPluginManifest(packageJson([request]));
    const capabilities = parsed.runtime.nativeCapabilities;

    expect(capabilities).toEqual([request]);
    expect(Object.isFrozen(capabilities)).toBe(true);
    expect(Object.isFrozen(capabilities?.[0]?.executables)).toBe(true);
    expect(Object.isFrozen(capabilities?.[0]?.executables[0]?.permissions.args)).toBe(true);
  });

  it('未声明原生能力时缺省为拒绝，不生成隐式请求', () => {
    const parsed = parseToposPluginManifest(packageJson());

    expect(parsed.runtime.nativeCapabilities).toBeUndefined();
    expect(parsed.runtime.nativeCapabilities ?? []).toEqual([]);
  });

  it.each([
    ['future version', processRequest({ version: 2 })],
    ['request unknown', processRequest({ unexpected: true })],
    [
      'permissions unknown',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'packaged',
            path: 'bin/worker',
            sha256: `sha256:${'a'.repeat(64)}`,
            permissions: { ...permissions, shell: true },
          },
        ],
      }),
    ],
    [
      'permissions missing',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'packaged',
            path: 'bin/worker',
            sha256: `sha256:${'a'.repeat(64)}`,
            permissions: { ...permissions, restart: undefined },
          },
        ],
      }),
    ],
    [
      'absolute packaged path',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'packaged',
            path: '/bin/worker',
            sha256: `sha256:${'a'.repeat(64)}`,
            permissions,
          },
        ],
      }),
    ],
    [
      'escaping packaged path',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'packaged',
            path: '../worker',
            sha256: `sha256:${'a'.repeat(64)}`,
            permissions,
          },
        ],
      }),
    ],
    [
      'invalid digest',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'packaged',
            path: 'bin/worker',
            sha256: 'sha256:not-a-digest',
            permissions,
          },
        ],
      }),
    ],
    [
      'system path instead of bare name',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'system',
            commandNames: ['/usr/bin/node'],
            permissions,
          },
        ],
      }),
    ],
  ])('拒绝 $0', (_label, request) => {
    expect(() => parseToposPluginManifest(packageJson([request]))).toThrowError(
      PluginManifestError,
    );
  });

  it('system 空命令集只有显式 userSelected 才有效', () => {
    const invalid = processRequest({
      executables: [{ id: 'worker', source: 'system', commandNames: [], permissions }],
    });
    const valid = processRequest({
      executables: [
        { id: 'worker', source: 'system', commandNames: [], userSelected: true, permissions },
      ],
    });

    expect(() => parseToposPluginManifest(packageJson([invalid]))).toThrowError(
      PluginManifestError,
    );
    expect(parseToposPluginManifest(packageJson([valid])).runtime.nativeCapabilities).toEqual([
      valid,
    ]);
  });
});

describe('system 程序的授权绑定方式', () => {
  const minimum = `${String(PROCESS_ENTRY_BINDING_MIN_PROTOCOL.major)}.${String(PROCESS_ENTRY_BINDING_MIN_PROTOCOL.minor)}`;
  const below = `${String(PROCESS_ENTRY_BINDING_MIN_PROTOCOL.major)}.${String(PROCESS_ENTRY_BINDING_MIN_PROTOCOL.minor - 1)}`;
  const system = (extra: Readonly<Record<string, unknown>>) =>
    processRequest({
      executables: [
        { id: 'worker', source: 'system', commandNames: ['node'], permissions, ...extra },
      ],
    });

  it.each(['entry', 'content'])('协议够新时接受 binding=%s 并原样保留', (binding) => {
    const request = system({ binding });

    expect(
      parseToposPluginManifest(packageJson([request], minimum)).runtime.nativeCapabilities,
    ).toEqual([request]);
  });

  it.each([
    ['协议低于引入版本', system({ binding: 'entry' }), below],
    ['取值未知', system({ binding: 'path' }), minimum],
    [
      'packaged 程序声明绑定方式',
      processRequest({
        executables: [
          {
            id: 'worker',
            source: 'packaged',
            path: 'bin/worker',
            sha256: `sha256:${'a'.repeat(64)}`,
            binding: 'entry',
            permissions,
          },
        ],
      }),
      minimum,
    ],
  ])('拒绝：%s', (_label, request, protocol) => {
    expect(() => parseToposPluginManifest(packageJson([request], protocol))).toThrowError(
      PluginManifestError,
    );
  });
});
