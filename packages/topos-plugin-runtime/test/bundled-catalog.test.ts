import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import {
  PluginCatalogError,
  generateBundledPluginCatalog,
  parseBundledPluginCatalog,
  parsePluginDistributionPolicy,
} from '@/index.js';

function manifest(
  id: string,
  dependencies: ToposPluginManifest['capability']['dependencies'] = [],
): ToposPluginManifest {
  return {
    id,
    connection: { kind: 'none' },
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id,
      title: id,
      description: id,
      defaultEnabled: true,
      activation: 'next-run',
      dependencies,
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: [],
      topics: [],
      surfaces: [],
      appActions: [],
      catalogs: [],
      cliCommands: [],
      diagnostics: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

describe('bundled plugin catalog', () => {
  it('契约清单经发行目录往返后保留全部声明，未知字段仍被拒绝', () => {
    const base = manifest('@fixture/catalog');
    const { id, version, ...declaration } = base;
    const one = parseToposPluginManifest(
      JSON.stringify({
        name: id,
        version,
        toposPlugin: {
          ...declaration,
          protocol: '1.11',
          network: { hosts: ['127.0.0.1:8080'] },
          connection: {
            kind: 'apiKey',
            fields: [{ key: 'token', label: '访问凭据', secret: true }],
          },
          declares: {
            ...base.declares,
            controls: ['fixture.detect', 'fixture.listModels'],
            modelProviders: [
              { kind: 'fixture', displayName: '本机模型', icon: 'cpu', local: true },
            ],
          },
        },
      }),
    );
    const catalog = {
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest: one,
          pluginKey: 'p_QGZpeHR1cmUvY2F0YWxvZw',
          packageRoot: 'packages/fixture',
          digest: `sha256:${'a'.repeat(64)}`,
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    };
    expect(parseBundledPluginCatalog(JSON.stringify(catalog)).entries[0]?.manifest).toEqual(one);
    catalog.entries[0]!.manifest = { ...one, unexpected: true } as ToposPluginManifest;
    expect(() => parseBundledPluginCatalog(JSON.stringify(catalog))).toThrow(PluginCatalogError);
  });

  it('策略只选包和安全政策，目录贡献事实来自 manifest 且输出确定', () => {
    const base = manifest('@scope/base');
    const consumer = manifest('@scope/consumer', [
      { id: base.id, range: '^1.0.0', required: true },
    ]);
    const policy = parsePluginDistributionPolicy(
      JSON.stringify({
        version: 1,
        profiles: {
          desktop: {
            plugins: [
              { package: consumer.id, trusted: true, removable: false, nativeCapabilities: [] },
              { package: base.id, trusted: true, removable: false, nativeCapabilities: [] },
            ],
          },
        },
      }),
    );

    const catalog = generateBundledPluginCatalog(policy, 'desktop', [
      { manifest: consumer, packageRoot: '/repo/consumer', digest: 'sha256:consumer' },
      { manifest: base, packageRoot: '/repo/base', digest: 'sha256:base' },
    ]);

    expect(catalog.entries.map((one) => one.manifest.id)).toEqual([base.id, consumer.id]);
    expect(catalog.entries[1]).toMatchObject({
      manifest: { declares: consumer.declares },
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
    });
  });

  it('发行 profile 的版本化原生能力 ceiling 原样进入 catalog policy', () => {
    const one = manifest('@scope/process-owner');
    const process = { version: 1, executables: [{ requestId: 'check' }] };
    const policy = parsePluginDistributionPolicy(
      JSON.stringify({
        version: 1,
        profiles: {
          desktop: {
            plugins: [
              {
                package: one.id,
                trusted: true,
                removable: false,
                nativeCapabilities: ['process'],
                nativeCapabilityPolicies: { process },
              },
            ],
          },
        },
      }),
    );

    const catalog = generateBundledPluginCatalog(policy, 'desktop', [
      {
        manifest: one,
        packageRoot: '/repo/process-owner',
        digest: `sha256:${'a'.repeat(64)}`,
      },
    ]);

    expect(catalog.entries[0]?.policy.nativeCapabilityPolicies).toEqual({ process });
  });

  it('发行 ceiling 进入 catalog 时递归快照且不可变', () => {
    const one = manifest('@scope/process-owner');
    const process = { version: 1, executables: [{ requestId: 'check' }] };
    const policy = {
      version: 1 as const,
      profiles: {
        desktop: {
          plugins: [
            {
              package: one.id,
              trusted: true,
              removable: false,
              nativeCapabilities: ['process'],
              nativeCapabilityPolicies: { process },
            },
          ],
        },
      },
    };

    const catalog = generateBundledPluginCatalog(policy, 'desktop', [
      {
        manifest: one,
        packageRoot: 'packages/process-owner',
        digest: `sha256:${'a'.repeat(64)}`,
      },
    ]);
    process.executables[0]!.requestId = 'mutated-after-generation';
    const policies = catalog.entries[0]!.policy.nativeCapabilityPolicies!;
    const catalogProcess = policies.process as {
      readonly executables: readonly { readonly requestId: string }[];
    };

    expect(catalogProcess.executables[0]?.requestId).toBe('check');
    expect([
      Object.isFrozen(policies),
      Object.isFrozen(catalogProcess),
      Object.isFrozen(catalogProcess.executables),
      Object.isFrozen(catalogProcess.executables[0]),
    ]).toEqual([true, true, true, true]);
  });

  it('可选依赖缺席时仍生成消费方目录，存在时按提供方优先排序并记录闭包', () => {
    const tracker = manifest('@fixture/plugin-tracker');
    const notes = manifest('@fixture/plugin-notes', [
      { id: tracker.id, range: '^1.0.0', required: false },
    ]);
    const policy = (plugins: readonly string[]) =>
      parsePluginDistributionPolicy(
        JSON.stringify({
          version: 1,
          profiles: {
            desktop: {
              plugins: plugins.map((one) => ({
                package: one,
                trusted: true,
                removable: false,
                nativeCapabilities: [],
              })),
            },
          },
        }),
      );

    const notesOnly = generateBundledPluginCatalog(policy([notes.id]), 'desktop', [
      { manifest: notes, packageRoot: '/repo/notes', digest: 'sha256:notes' },
    ]);
    const together = generateBundledPluginCatalog(policy([notes.id, tracker.id]), 'desktop', [
      { manifest: notes, packageRoot: '/repo/notes', digest: 'sha256:notes' },
      { manifest: tracker, packageRoot: '/repo/tracker', digest: 'sha256:tracker' },
    ]);

    expect(notesOnly.entries.map((one) => one.manifest.id)).toEqual([notes.id]);
    expect(notesOnly.entries[0]?.dependencyClosure).toEqual([]);
    expect(together.entries.map((one) => one.manifest.id)).toEqual([tracker.id, notes.id]);
    expect(together.entries[1]?.dependencyClosure).toEqual([tracker.id]);
  });

  it.each([
    {
      name: '重复选择',
      policy: {
        version: 1,
        profiles: {
          desktop: {
            plugins: [
              { package: '@scope/base', trusted: true, removable: false, nativeCapabilities: [] },
              { package: '@scope/base', trusted: true, removable: false, nativeCapabilities: [] },
            ],
          },
        },
      },
      packages: [{ manifest: manifest('@scope/base'), packageRoot: '/base', digest: 'x' }],
    },
    {
      name: '缺少策略包',
      policy: {
        version: 1,
        profiles: {
          desktop: {
            plugins: [
              {
                package: '@scope/missing',
                trusted: true,
                removable: false,
                nativeCapabilities: [],
              },
            ],
          },
        },
      },
      packages: [],
    },
    {
      name: 'required 依赖未进入发行集合',
      policy: {
        version: 1,
        profiles: {
          desktop: {
            plugins: [
              {
                package: '@scope/consumer',
                trusted: true,
                removable: false,
                nativeCapabilities: [],
              },
            ],
          },
        },
      },
      packages: [
        {
          manifest: manifest('@scope/consumer', [
            { id: '@scope/base', range: '*', required: true },
          ]),
          packageRoot: '/consumer',
          digest: 'x',
        },
      ],
    },
  ])('$name 时失败', ({ policy, packages }) => {
    expect(() =>
      generateBundledPluginCatalog(
        parsePluginDistributionPolicy(JSON.stringify(policy)),
        'desktop',
        packages,
      ),
    ).toThrowError(PluginCatalogError);
  });

  it('严格解析生成物并拒绝逃离 catalog 根的包路径', () => {
    const one = manifest('@scope/base');
    const catalog = {
      version: 1,
      profile: 'desktop',
      runtimeDependencies: {
        root: 'node_modules',
        digest: `sha256:${'b'.repeat(64)}`,
      },
      entries: [
        {
          manifest: one,
          packageRoot: 'packages/base/digest',
          digest: `sha256:${'a'.repeat(64)}`,
          pluginKey: 'p_QHNjb3BlL2Jhc2U',
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    };

    expect(parseBundledPluginCatalog(JSON.stringify(catalog))).toEqual(catalog);
    expect(() =>
      parseBundledPluginCatalog(
        JSON.stringify({
          ...catalog,
          entries: [{ ...catalog.entries[0], packageRoot: '../outside' }],
        }),
      ),
    ).toThrowError(PluginCatalogError);
    expect(() =>
      parseBundledPluginCatalog(
        JSON.stringify({
          ...catalog,
          runtimeDependencies: { ...catalog.runtimeDependencies, root: '../outside' },
        }),
      ),
    ).toThrowError(PluginCatalogError);
  });
});
