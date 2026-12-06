import { describe, expect, it } from 'vitest';

import {
  CONNECTION_METHODS,
  PluginManifestError,
  parseToposPluginManifest,
  pluginIdOf,
  pluginKeyOf,
} from '@/index.js';

function manifest(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name: '@scope/example-plugin',
    version: '1.2.3',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'example',
        title: '示例能力',
        description: '用于验证统一插件契约。',
        icon: { kind: 'symbol', name: 'puzzle-piece' },
        activation: 'immediate',
        activationDescription: '更改立即生效。',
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
      ...overrides,
    },
  });
}

describe('统一插件清单', () => {
  it('网络清单只接受精确域名，不接受通配符、路径或附带凭证的地址', () => {
    expect(
      parseToposPluginManifest(
        manifest({ protocol: '1.11', network: { hosts: ['localhost', '127.0.0.1:4801'] } }),
      ).network?.hosts,
    ).toEqual(['localhost', '127.0.0.1:4801']);
    for (const host of ['*.localhost', 'localhost/path', 'user:pass@localhost']) {
      expect(() =>
        parseToposPluginManifest(manifest({ protocol: '1.11', network: { hosts: [host] } })),
      ).toThrow();
    }
  });

  it('维护贡献声明接受唯一标识并拒绝重复或越界标识', () => {
    const source = JSON.parse(manifest()) as { toposPlugin: { declares: Record<string, unknown> } };
    source.toposPlugin.declares.storageMaintenance = [{ id: 'sample-cache-entries' }];
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.storageMaintenance).toEqual([
      { id: 'sample-cache-entries' },
    ]);
    source.toposPlugin.declares.storageMaintenance = [{ id: '../unsafe' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    source.toposPlugin.declares.storageMaintenance = [{ id: 'cache' }, { id: 'cache' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
  });
  it('预览提供方声明需使用唯一的稳定标识', () => {
    const source = JSON.parse(manifest()) as { toposPlugin: { declares: Record<string, unknown> } };
    source.toposPlugin.declares.previewProviders = [{ id: 'local-preview' }];
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.previewProviders).toEqual([
      { id: 'local-preview' },
    ]);
    source.toposPlugin.declares.previewProviders = [{ id: 'same' }, { id: 'same' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrowError(
      PluginManifestError,
    );
  });
  it('工具展示 descriptor 三格同时校验并冻结，工具标识不得重复', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { declares: { tools: unknown[] } };
    };
    source.toposPlugin.declares.tools = [
      {
        id: 'fixture_tool',
        title: '示例工具',
        icon: { kind: 'symbol', name: 'puzzle' },
        presentation: { kind: 'descriptor', version: 1, tone: 'blue' },
      },
    ];

    expect(parseToposPluginManifest(JSON.stringify(source)).declares.tools).toEqual(
      source.toposPlugin.declares.tools,
    );

    source.toposPlugin.declares.tools = [{ id: 'fixture_tool', title: '缺少其余展示字段' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrowError(
      PluginManifestError,
    );
    source.toposPlugin.declares.tools = [{ id: 'duplicate' }, { id: 'duplicate' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrowError(
      PluginManifestError,
    );
  });

  it('只接受 toposPlugin，并从 npm 字段取得唯一身份', () => {
    const parsed = parseToposPluginManifest(manifest());

    expect(parsed.id).toBe('@scope/example-plugin');
    expect(parsed.version).toBe('1.2.3');
    expect(parsed.protocol).toEqual({ major: 1, minor: 0 });
    expect(parsed.runtime).toEqual({ entry: 'dist/plugin.js' });
    expect(parsed.capability).toMatchObject({
      icon: { kind: 'symbol', name: 'puzzle-piece' },
      activation: 'immediate',
      activationDescription: '更改立即生效。',
    });
    expect(parsed.declares.cliCommands).toEqual([]);
    expect(parsed.declares.topics).toEqual([]);
    expect(Object.isFrozen(parsed.declares.topics)).toBe(true);
  });

  it('订阅主题只允许非空且唯一的稳定标识', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          topics: ['tasks.changed', 'tasks.progress'],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    );

    expect(parsed.declares.topics).toEqual(['tasks.changed', 'tasks.progress']);

    for (const topics of [[''], ['tasks.changed', 'tasks.changed']]) {
      expect(() =>
        parseToposPluginManifest(
          manifest({
            declares: {
              tools: [],
              prompts: [],
              controls: [],
              topics,
              surfaces: [],
              appActions: [],
              events: [],
              interceptors: [],
              backgroundServices: [],
              providedSlots: [],
              consumedSlots: [],
            },
          }),
        ),
      ).toThrowError(PluginManifestError);
    }
  });

  it('命令行入口只声明稳定命令名与展示信息，不把宿主处理器写进清单', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        protocol: '1.1',
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          cliCommands: [{ id: 'example', title: '示例命令', description: '执行示例操作。' }],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    );

    expect(parsed.declares.cliCommands).toEqual([
      { id: 'example', title: '示例命令', description: '执行示例操作。' },
    ]);
    expect(parsed.protocol).toEqual({ major: 1, minor: 1 });
  });

  it('旧命令行兼容声明随协议 v2 删除：清单里出现即整份拒收，不静默忽略', () => {
    expect(() =>
      parseToposPluginManifest(
        manifest({
          protocol: '1.2',
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [],
            appActions: [],
            legacyCliCompatibilities: [
              {
                id: 'legacy-run',
                version: 1,
                command: 'run',
                triggerOptions: ['--fixture-profile'],
                removeIn: '2.0.0',
              },
            ],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        }),
      ),
    ).toThrowError(PluginManifestError);
  });

  it('诊断目标只声明稳定标识，实现留在受信入口', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        protocol: '1.2',
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          diagnostics: [{ id: 'catalog' }],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    );

    expect(parsed.declares.diagnostics).toEqual([{ id: 'catalog' }]);
    expect(parsed.protocol).toEqual({ major: 1, minor: 2 });
  });

  it('会话输入认领只声明稳定标识；不是数组即整份拒收', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.sessionInputs = [{ id: 'mentions' }];
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.sessionInputs).toEqual([
      { id: 'mentions' },
    ]);
    expect(parseToposPluginManifest(manifest()).declares.sessionInputs).toBeUndefined();
    source.toposPlugin.declares.sessionInputs = { id: 'mentions' };
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
  });

  it('会话上下文贡献只声明稳定标识，需要协议 1.15；不是数组即整份拒收', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { protocol: string; declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.sessionContexts = [{ id: 'main' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    source.toposPlugin.protocol = '1.15';
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.sessionContexts).toEqual([
      { id: 'main' },
    ]);
    expect(parseToposPluginManifest(manifest()).declares.sessionContexts).toBeUndefined();
    source.toposPlugin.declares.sessionContexts = { id: 'main' };
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
  });

  it('会话工具访问只认 true，需要协议 1.16；低于它或写成别的值即整份拒收', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { protocol: string; declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.sessionToolAccess = true;
    source.toposPlugin.protocol = '1.15';
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    source.toposPlugin.protocol = '1.16';
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.sessionToolAccess).toBe(true);
    expect(parseToposPluginManifest(manifest()).declares.sessionToolAccess).toBeUndefined();
    for (const value of [false, 'yes', 1, []]) {
      source.toposPlugin.declares.sessionToolAccess = value;
      expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    }
  });

  it('工具审批规则访问只认 true，需要协议 1.17；低于它或写成别的值即整份拒收', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { protocol: string; declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.toolApprovalAccess = true;
    source.toposPlugin.protocol = '1.16';
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    source.toposPlugin.protocol = '1.17';
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.toolApprovalAccess).toBe(true);
    expect(parseToposPluginManifest(manifest()).declares.toolApprovalAccess).toBeUndefined();
    for (const value of [false, 'yes', 1, []]) {
      source.toposPlugin.declares.toolApprovalAccess = value;
      expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    }
  });

  it('运行期工具的会话开放只认 true，需要协议 1.19；低于它或写成别的值即整份拒收', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { protocol: string; declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.runToolSessionAccess = true;
    source.toposPlugin.protocol = '1.18';
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    source.toposPlugin.protocol = '1.19';
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.runToolSessionAccess).toBe(
      true,
    );
    expect(parseToposPluginManifest(manifest()).declares.runToolSessionAccess).toBeUndefined();
    for (const value of [false, 'yes', 1, []]) {
      source.toposPlugin.declares.runToolSessionAccess = value;
      expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    }
  });

  it('工具的会话访问标记与会话工具访问同一条协议下限：1.15 拒收，1.16 通过，不带标记不受限', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { protocol: string; declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.tools = [{ id: 'fixture_open', sessionAccess: true }];
    source.toposPlugin.protocol = '1.15';
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
    source.toposPlugin.protocol = '1.16';
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.tools).toEqual([
      { id: 'fixture_open', sessionAccess: true },
    ]);
    source.toposPlugin.declares.tools = [{ id: 'fixture_open' }];
    source.toposPlugin.protocol = '1.0';
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.tools).toEqual([
      { id: 'fixture_open' },
    ]);
  });

  it('召唤目录只声明稳定标识；不是数组即整份拒收', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { declares: Record<string, unknown> };
    };
    source.toposPlugin.declares.summonProviders = [{ id: 'roster' }];
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.summonProviders).toEqual([
      { id: 'roster' },
    ]);
    expect(parseToposPluginManifest(manifest()).declares.summonProviders).toBeUndefined();
    source.toposPlugin.declares.summonProviders = { id: 'roster' };
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrow(PluginManifestError);
  });

  it('专家包兼容迁移声明独立静态入口，投影只声明稳定标识', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        protocol: '1.2',
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          expertPackageMigrations: [{ id: 'legacy-items', entry: 'dist/expert-compat.js' }],
          expertPackageProjections: [{ id: 'catalog-items' }],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    );

    expect(parsed.declares.expertPackageMigrations).toEqual([
      { id: 'legacy-items', entry: 'dist/expert-compat.js' },
    ]);
    expect(parsed.declares.expertPackageProjections).toEqual([{ id: 'catalog-items' }]);
  });

  it('专家目录贡献只声明唯一的稳定标识', () => {
    const source = JSON.parse(
      manifest({
        protocol: '1.6',
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          experts: [{ id: 'workspace-experts' }],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    ) as { toposPlugin: { declares: { experts: unknown[] } } };

    const experts = parseToposPluginManifest(JSON.stringify(source)).declares.experts;
    expect(experts).toEqual([{ id: 'workspace-experts' }]);
    expect(Object.isFrozen(experts)).toBe(true);
    expect(Object.isFrozen(experts?.[0])).toBe(true);

    source.toposPlugin.declares.experts = [{ id: 'duplicate' }, { id: 'duplicate' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrowError(
      PluginManifestError,
    );

    source.toposPlugin.declares.experts = [{ id: 'workspace-experts', entry: 'forbidden.js' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrowError(
      PluginManifestError,
    );
  });

  it('共享目录只声明稳定标识，目录内容由插件运行时贡献', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        protocol: '1.6',
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          catalogs: [{ id: 'fixture-catalog', projectionTarget: 'fixture.summary' }],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    );

    expect(parsed.declares.catalogs).toEqual([
      { id: 'fixture-catalog', projectionTarget: 'fixture.summary' },
    ]);
    expect(parsed.protocol).toEqual({ major: 1, minor: 6 });
  });

  it('拒绝旧 toposKernel 身份', () => {
    const legacy = JSON.stringify({
      name: '@scope/legacy-plugin',
      version: '1.0.0',
      toposKernel: { entry: 'dist/index.js', registers: { tools: ['legacy_tool'] } },
    });

    expect(() => parseToposPluginManifest(legacy)).toThrowError(PluginManifestError);
  });

  it('拒绝语义字段中的未知键，但保留 annotations 开放区', () => {
    expect(() => parseToposPluginManifest(manifest({ unexpectedBehavior: true }))).toThrowError(
      /unexpectedBehavior/u,
    );

    const parsed = parseToposPluginManifest(
      manifest({ annotations: { vendor: { release: 'stable' } } }),
    );
    expect(parsed.annotations).toEqual({ vendor: { release: 'stable' } });
  });

  it('拒绝越出包根的入口', () => {
    expect(() =>
      parseToposPluginManifest(manifest({ runtime: { entry: '../outside.js' } })),
    ).toThrowError(/包根/u);
  });

  it('compat 键已随 v1 断代删除，出现即按未知键拒绝（design §23.3）', () => {
    expect(() =>
      parseToposPluginManifest(
        manifest({
          compat: {
            entry: 'dist/compat.js',
            version: '1.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.synthetic.event'],
            ownedLegacyToolIds: [],
          },
        }),
      ),
    ).toThrowError(PluginManifestError);
  });

  it('解析带语义版本范围和可选性的依赖声明', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        capability: {
          key: 'example',
          title: '示例能力',
          description: '用于验证统一插件契约。',
          defaultEnabled: true,
          dependencies: [
            { id: '@scope/required', range: '^1.2.0', required: true },
            { id: '@scope/optional', range: '>=2.0.0 <3.0.0', required: false },
          ],
          requires: ['@scope/required'],
          modelSlots: [],
        },
      }),
    );

    expect(parsed.capability.dependencies).toEqual([
      { id: '@scope/required', range: '^1.2.0', required: true },
      { id: '@scope/optional', range: '>=2.0.0 <3.0.0', required: false },
    ]);
  });

  it('解析闭合的界面声明并保留插件包内入口', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [
            {
              id: 'fixture-workspace',
              title: '夹具工作台',
              icon: 'puzzle',
              slot: 'route',
              layout: 'workspace',
              entry: 'dist/surfaces/workspace.html',
              execution: 'embedded',
              lifecycle: 'runtime',
            },
            {
              id: 'fixture-settings',
              title: '夹具设置',
              icon: 'settings',
              slot: 'settings',
              layout: 'panel',
              entry: 'dist/surfaces/settings.html',
              lifecycle: 'management',
              settingsPlacement: 'diagnostics',
            },
            {
              id: 'fixture-observer',
              title: '夹具观察面',
              icon: 'pulse',
              slot: 'conversation-overlay',
              layout: 'panel',
              entry: 'dist/surfaces/observer.html',
              lifecycle: 'runtime',
              conversationVisibility: 'pinned',
            },
            {
              id: 'fixture-input',
              title: '夹具输入请求',
              icon: 'question',
              slot: 'input-request',
              layout: 'inline',
              entry: 'dist/surfaces/input.html',
              lifecycle: 'runtime',
            },
          ],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      }),
    );

    expect(parsed.declares.surfaces).toEqual([
      {
        id: 'fixture-workspace',
        title: '夹具工作台',
        icon: 'puzzle',
        slot: 'route',
        layout: 'workspace',
        entry: 'dist/surfaces/workspace.html',
        execution: 'embedded',
        lifecycle: 'runtime',
      },
      {
        id: 'fixture-settings',
        title: '夹具设置',
        icon: 'settings',
        slot: 'settings',
        layout: 'panel',
        entry: 'dist/surfaces/settings.html',
        lifecycle: 'management',
        settingsPlacement: 'diagnostics',
      },
      {
        id: 'fixture-observer',
        title: '夹具观察面',
        icon: 'pulse',
        slot: 'conversation-overlay',
        layout: 'panel',
        entry: 'dist/surfaces/observer.html',
        lifecycle: 'runtime',
        conversationVisibility: 'pinned',
      },
      {
        id: 'fixture-input',
        title: '夹具输入请求',
        icon: 'question',
        slot: 'input-request',
        layout: 'inline',
        entry: 'dist/surfaces/input.html',
        lifecycle: 'runtime',
      },
    ]);
  });

  it('界面执行域只接受 embedded 或 isolated，缺省保持 isolated 兼容', () => {
    const source = JSON.parse(manifest()) as {
      toposPlugin: { declares: Record<string, unknown> };
    };
    const route = {
      id: 'fixture-route',
      title: '夹具页面',
      icon: 'puzzle',
      slot: 'route',
      layout: 'page',
      entry: 'dist/surfaces/index.js',
      lifecycle: 'runtime',
    };
    source.toposPlugin.declares.surfaces = [route];
    expect(
      parseToposPluginManifest(JSON.stringify(source)).declares.surfaces[0],
    ).not.toHaveProperty('execution');
    source.toposPlugin.declares.surfaces = [{ ...route, execution: 'isolated' }];
    expect(parseToposPluginManifest(JSON.stringify(source)).declares.surfaces[0]).toMatchObject({
      execution: 'isolated',
    });
    source.toposPlugin.declares.surfaces = [{ ...route, execution: 'same-realm' }];
    expect(() => parseToposPluginManifest(JSON.stringify(source))).toThrowError(
      PluginManifestError,
    );
  });

  it('拒绝在非 settings 界面上声明设置区放置位置', () => {
    expect(() =>
      parseToposPluginManifest(
        manifest({
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [
              {
                id: 'fixture-route',
                title: '夹具页面',
                icon: 'puzzle',
                slot: 'route',
                layout: 'page',
                entry: 'dist/surfaces/index.html',
                lifecycle: 'runtime',
                settingsPlacement: 'diagnostics',
              },
            ],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        }),
      ),
    ).toThrow(/settingsPlacement.*settings/);
  });

  it('解析与行为入口分离的迁移入口及精确旧数据选择器', () => {
    const parsed = parseToposPluginManifest(
      manifest({
        migration: {
          entry: 'dist/migrate.js',
          legacySources: [
            {
              id: 'legacy-model-binding',
              locator: 'doc:config.json',
              selectors: ['/models/legacyRendererId', '/models/profiles'],
              required: true,
            },
          ],
          targets: [
            {
              locator: 'doc:config.json',
              selectors: ['/models/bindings/fixture.renderer'],
            },
          ],
        },
      }),
    );

    expect(parsed.migration).toEqual({
      entry: 'dist/migrate.js',
      legacySources: [
        {
          id: 'legacy-model-binding',
          locator: 'doc:config.json',
          selectors: ['/models/legacyRendererId', '/models/profiles'],
          required: true,
        },
      ],
      targets: [
        {
          locator: 'doc:config.json',
          selectors: ['/models/bindings/fixture.renderer'],
        },
      ],
    });
  });

  it.each([
    { entry: '../migrate.js', legacySources: [], targets: [] },
    {
      entry: 'dist/migrate.js',
      legacySources: [{ id: 'legacy', locator: 'doc:config.json', selectors: [] }],
      targets: [],
    },
    {
      entry: 'dist/migrate.js',
      legacySources: [
        { id: 'same', locator: 'doc:config.json', selectors: ['/one'] },
        { id: 'same', locator: 'doc:config.json', selectors: ['/two'] },
      ],
      targets: [],
    },
    {
      entry: 'dist/migrate.js',
      legacySources: [{ id: 'legacy', locator: 'doc:../secret.json', selectors: ['/one'] }],
      targets: [],
    },
    {
      entry: 'dist/migrate.js',
      legacySources: [
        {
          id: 'legacy',
          locator: 'doc:config.json',
          selectors: ['/one', '/one'],
        },
      ],
      targets: [],
    },
    {
      entry: 'dist/migrate.js',
      legacySources: [],
      targets: [
        { locator: 'doc:config.json', selectors: ['/one'] },
        { locator: 'doc:config.json', selectors: ['/one'] },
      ],
    },
  ])('拒绝越界、不完整或来源标识冲突的迁移声明 %#', (migration) => {
    expect(() => parseToposPluginManifest(manifest({ migration }))).toThrowError(
      PluginManifestError,
    );
  });

  it.each([
    { id: 'missing-fields' },
    {
      id: 'bad-slot',
      title: '错误槽位',
      icon: 'puzzle',
      slot: 'overlay',
      layout: 'panel',
      entry: 'dist/surface.html',
      lifecycle: 'runtime',
    },
    {
      id: 'bad-lifecycle',
      title: '错误生命周期',
      icon: 'puzzle',
      slot: 'route',
      layout: 'page',
      entry: 'dist/surface.html',
      lifecycle: 'trusted',
    },
    {
      id: 'management-route',
      title: '错误管理页',
      icon: 'puzzle',
      slot: 'route',
      layout: 'page',
      entry: 'dist/surface.html',
      lifecycle: 'management',
    },
    {
      id: 'outside-package',
      title: '越界入口',
      icon: 'puzzle',
      slot: 'route',
      layout: 'page',
      entry: '../outside.html',
      lifecycle: 'runtime',
    },
    {
      id: 'route-with-conversation-visibility',
      title: '错误会话条件',
      icon: 'puzzle',
      slot: 'route',
      layout: 'page',
      entry: 'dist/surface.html',
      lifecycle: 'runtime',
      conversationVisibility: 'pinned',
    },
    {
      id: 'input-request-with-page-layout',
      title: '错误输入请求',
      icon: 'question',
      slot: 'input-request',
      layout: 'page',
      entry: 'dist/surface.html',
      lifecycle: 'runtime',
    },
  ])('拒绝不完整、越界或违反生命周期约束的界面声明 %#', (surface) => {
    expect(() =>
      parseToposPluginManifest(
        manifest({
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [surface],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        }),
      ),
    ).toThrowError(PluginManifestError);
  });
});

describe('插件键编码', () => {
  it('编码可逆，且不会把不同 npm 名称压成同一个路径键', () => {
    expect(pluginKeyOf('@scope/a-b')).toBe('p_QHNjb3BlL2EtYg');
    expect(pluginKeyOf('@scope/a_b')).toBe('p_QHNjb3BlL2FfYg');
    expect(pluginKeyOf('@scope/a-b')).not.toBe(pluginKeyOf('@scope/a_b'));
    expect(pluginIdOf(pluginKeyOf('@scope/a-b'))).toBe('@scope/a-b');
  });
});

it('运行期反馈界面可以独立于当前路由声明', () => {
  const source = JSON.parse(manifest());
  source.toposPlugin.protocol = '1.7';
  source.toposPlugin.declares.surfaces = [
    {
      id: 'feedback',
      title: '运行反馈',
      icon: 'bell',
      slot: 'app-feedback',
      layout: 'inline',
      entry: 'dist/feedback.js',
      execution: 'embedded',
      lifecycle: 'runtime',
    },
  ];
  const parsed = parseToposPluginManifest(JSON.stringify(source));
  expect(parsed.declares.surfaces).toMatchObject([{ id: 'feedback', slot: 'app-feedback' }]);
});

it('连接协议方法保留给通用贡献，清单不得将其声明为插件 control', () => {
  const raw = JSON.parse(manifest());
  raw.toposPlugin.connection = { kind: 'apiKey' };
  raw.toposPlugin.declares.controls = [...CONNECTION_METHODS];
  expect(() => parseToposPluginManifest(JSON.stringify(raw))).toThrow(PluginManifestError);
  raw.toposPlugin.declares.controls = [];
  expect(parseToposPluginManifest(JSON.stringify(raw)).connection).toEqual({ kind: 'apiKey' });
});
