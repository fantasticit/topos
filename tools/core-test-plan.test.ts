import { existsSync, readFileSync } from 'node:fs';
import { withBrowserTestPlans } from './browser-test-plan.mjs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { selectBdd } from './core-test-plan.mjs';
import {
  coreTestPlansForChanges,
  loadWorkspacePackages,
  pnpmArgsForPlan,
} from './affected-tests.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const plan = (files: string[], scopeFiles = files) =>
  coreTestPlansForChanges(files, scopeFiles, loadWorkspacePackages(root), false, 'linux');

describe('核心推送门禁', () => {
  it('保留工具权限装配与宿主独立审计', () => {
    expect(plan(['packages/topos-core/src/composition/tools.ts'])).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining([
          'test/composition/denied-roots-wire.test.ts',
          'test/composition/runtime-read-wiring.test.ts',
          'test/composition/runtime-write-wiring.test.ts',
        ]),
      }),
    );
    expect(plan(['packages/topos-host/src/host.ts'])).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/host'],
        tests: expect.arrayContaining([
          'test/package/layer-boundaries.test.ts',
          'test/package/dependency-audit.test.ts',
        ]),
      }),
    );
    const workspaces = loadWorkspacePackages(root);
    for (const platform of ['linux', 'win32']) {
      const host = ['packages/topos-host/package.json'];
      expect(coreTestPlansForChanges(host, host, workspaces, false, platform)).toContainEqual(
        expect.objectContaining({
          packages: ['@topos/host'],
          tests: expect.arrayContaining(['test/package/dependency-audit.test.ts']),
        }),
      );
      const core = ['packages/topos-core/package.json'];
      expect(coreTestPlansForChanges(core, core, workspaces, false, platform)).toContainEqual(
        expect.objectContaining({
          packages: ['@topos/core'],
          tests: expect.arrayContaining(['test/package/']),
        }),
      );
      const cli = ['packages/topos-cli/package.json'];
      expect(coreTestPlansForChanges(cli, cli, workspaces, false, platform)).toContainEqual(
        expect.objectContaining({
          packages: ['@topos/cli'],
          tests: expect.arrayContaining(['test/package/']),
        }),
      );
    }
  });
  it('协议源码触发核心协议、架构审计与冒烟，但不触发下游整包或覆盖率', () => {
    const plans = plan(['packages/topos-core/src/protocol/frames.ts']);
    expect(plans).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining(['test/protocol/']),
      }),
    );
    expect(plans).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/plugin-acceptance'],
        tests: expect.arrayContaining(['test/package']),
      }),
    );
    expect(plans.some(({ script }) => script === 'test' || script === 'test:coverage')).toBe(false);
    const bdd = plans.find(({ script }) => script === 'test:bdd');
    expect(bdd && pnpmArgsForPlan(bdd)).toEqual([
      'run',
      'test:bdd',
      'e2e/features/session-recovery.feature',
    ]);
  });

  it('核心权限守卫改动运行实际越界用例，开发宿主改动保留页面凭证审计', () => {
    expect(plan(['packages/topos-core/src/tools/guard.ts'])).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining(['test/tools/fs-scope.test.ts', 'test/tools/search.test.ts']),
      }),
    );
    expect(plan(['packages/topos-app/vite-plugin-host.ts'])).toContainEqual(
      expect.objectContaining({
        packages: ['topos-desktop'],
        tests: expect.arrayContaining(['test/page-credentials.test.ts']),
      }),
    );
  });

  it.each(['fs-write.ts', 'fs-edit.ts'])('文件修改工具 %s 触发真实边界和防盲写测试', (file) => {
    expect(plan([`packages/topos-core/src/tools/${file}`])).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining([
          'test/tools/boundary-follows-mode.test.ts',
          'test/tools/fs-tools.test.ts',
        ]),
      }),
    );
  });

  it.each([
    [
      'packages/topos-core/src/tools/search.ts',
      '@topos/core',
      'test/tools/daemon-token-read.test.ts',
    ],
    ['packages/topos-host/src/boundary.ts', '@topos/host', 'test/boundary-runtime.test.ts'],
    ['packages/topos-host/src/listen.ts', '@topos/host', 'test/listen-ticket.test.ts'],
    ['packages/topos-host/src/token.ts', '@topos/host', 'test/token.test.ts'],
    ['packages/topos-cli/src/cli.ts', '@topos/cli', 'test/plugin-cli-wire.test.ts'],
  ])('单独修改 %s 仍运行对应权限回归', (file, workspace, test) => {
    expect(plan([file])).toContainEqual(
      expect.objectContaining({
        packages: [workspace],
        tests: expect.arrayContaining([test]),
      }),
    );
  });

  it('插件界面凭证改动运行客户端、宿主与浏览器安全回归', () => {
    const workspaces = loadWorkspacePackages(root);
    for (const platform of ['linux', 'win32']) {
      const appSources = [
        'plugin-surface-token.ts',
        'surface-retention.tsx',
        'use-surface-channel.ts',
        'use-surface-session.ts',
      ];
      for (const file of appSources) {
        const app = [`packages/topos-app/src/app/routing/${file}`];
        expect(coreTestPlansForChanges(app, app, workspaces, false, platform)).toContainEqual(
          expect.objectContaining({
            packages: ['@topos/app'],
            tests: expect.arrayContaining([
              'test/app/routing/plugin-surface-renewal.test.tsx',
              'test/app/routing/plugin-surface-token.test.ts',
            ]),
          }),
        );
      }
      const host = ['packages/topos-host/src/plugin-surface.ts'];
      expect(coreTestPlansForChanges(host, host, workspaces, false, platform)).toContainEqual(
        expect.objectContaining({
          packages: ['@topos/host'],
          tests: expect.arrayContaining(['test/plugin-surface-renewal.test.ts']),
        }),
      );
    }
    for (const file of ['plugin-surface.ts', 'http-face.ts', 'listen.ts', 'host.ts']) {
      expect(plan([`packages/topos-host/src/${file}`])).toContainEqual(
        expect.objectContaining({
          packages: ['@topos/plugin-acceptance'],
          tests: expect.arrayContaining(['test/host/surface-browser-isolation-wire.test.ts']),
        }),
      );
    }
  });

  it.each(['package.json', 'pnpm-lock.yaml'])(
    '无法收窄的根改动 %s 运行发布与插件边界审计',
    (file) => {
      const workspaces = loadWorkspacePackages(root);
      for (const platform of ['linux', 'win32']) {
        expect(coreTestPlansForChanges([file], [file], workspaces, false, platform)).toContainEqual(
          expect.objectContaining({
            script: 'test:files',
            packages: ['@topos/plugin-acceptance'],
            tests: expect.arrayContaining(['test/package']),
          }),
        );
      }
    },
  );

  it.each(['package.json', 'pnpm-lock.yaml', 'packages/topos-host/src/bootstrap-credential.ts'])(
    '原有桌面专项的依赖 %s 仍触发桌面验收',
    (file) => {
      expect(plan([file]).filter(({ script }) => script === 'test:desktop')).toEqual([
        { script: 'test:desktop', packages: ['topos-desktop'] },
      ]);
    },
  );

  it('桌面验证配置变动触发桌面专项', () => {
    for (const file of ['vitest.push.config.ts', 'tsconfig.json', 'test/sidecar-bundle.test.ts']) {
      expect(plan([`packages/topos-desktop/${file}`])).toContainEqual({
        script: 'test:desktop',
        packages: ['topos-desktop'],
      });
    }
  });

  it('样式改动选择界面类型检查与插件边界，退役的浏览器用例不再进计划', () => {
    const files = ['packages/topos-app/src/app/onboarding/onboarding.module.css'];
    const workspaces = loadWorkspacePackages(root);
    for (const platform of ['linux', 'win32']) {
      const plans = coreTestPlansForChanges(files, files, workspaces, false, platform);
      expect(plans).toContainEqual(
        expect.objectContaining({
          script: 'typecheck',
          packages: expect.arrayContaining(['@topos/app']),
        }),
      );
      expect(plans).toContainEqual({
        script: 'test:files',
        packages: ['@topos/plugin-acceptance'],
        tests: ['test/package'],
      });
      expect(plans.some(({ script }) => script === 'test:browser')).toBe(false);
    }
  });

  it('本机模型进程和宿主实现触发各平台可执行的回归', () => {
    const workspaces = loadWorkspacePackages(root);
    const provider = ['packages/topos-host/src/local-model-provider.ts'];
    for (const platform of ['darwin', 'win32']) {
      const plans = coreTestPlansForChanges(provider, provider, workspaces, false, platform);
      expect(plans).toContainEqual({
        script: 'test:files',
        packages: ['@topos/model-catalog'],
        tests: ['test/local-model-transport.test.ts'],
      });
      expect(plans).toContainEqual(
        expect.objectContaining({
          packages: ['@topos/host'],
          tests: expect.arrayContaining([
            platform === 'win32'
              ? 'test/model-channel-rpc.test.ts'
              : 'test/local-model-provider.test.ts',
          ]),
        }),
      );
    }
  });

  it('普通原生改动与桌面包清单走桌面验收入口', () => {
    for (const file of [
      'packages/topos-desktop/src-tauri/src/lib.rs',
      'packages/topos-desktop/package.json',
    ]) {
      expect(plan([file])).toContainEqual({ script: 'test:desktop', packages: ['topos-desktop'] });
    }
  });

  it('原生 Windows 沿用精确测试和类型检查，并运行核心冒烟', () => {
    const files = [
      'packages/topos-core/src/exec/classify.ts',
      'packages/topos-core/test/exec/chain-selection.test.ts',
    ];
    const plans = coreTestPlansForChanges(
      files,
      files,
      loadWorkspacePackages(root),
      false,
      'win32',
    );
    expect(plans.find(({ script }) => script === 'typecheck')?.packages).toContain('@topos/core');
    expect(plans.flatMap(({ tests }) => tests ?? [])).toContain(
      'test/exec/chain-selection.test.ts',
    );
    expect(plans.flatMap(({ tests }) => tests ?? [])).not.toContain('test/exec/');
    expect(plans.some(({ script }) => script === 'test:bdd')).toBe(true);
  });

  it('宿主源码与已登记的模板选择对应流程，普通文档不触发 BDD', () => {
    expect(selectBdd(['packages/topos-host/src/run-driver.ts'])).toEqual([
      'e2e/features/run-outcome.feature',
    ]);
    expect(selectBdd(['packages/topos-host/src/envelope.ts'])).toEqual([
      'e2e/features/run-outcome.feature',
    ]);
    expect(selectBdd(['packages/topos-core/README.md'])).toEqual([]);
    expect(
      selectBdd(['openspec/changes/topos-honeycomb-workflows/examples/bid-review/WORKFLOW.md']),
    ).toEqual(['e2e/features/member-workflow.feature']);
  });

  it('Windows 接受实选的核心用例和 BDD，普通冒烟不可替代同行为用例', () => {
    const workspaces = loadWorkspacePackages(root);
    const windows = (file: string) =>
      coreTestPlansForChanges([file], [file], workspaces, false, 'win32');
    const token = windows('packages/topos-host/src/token.ts');
    expect(windows('packages/topos-host/src/host.ts')).toContainEqual({
      script: 'test:bdd',
      packages: [],
      tests: ['e2e/features/run-outcome.feature', 'e2e/features/session-recovery.feature'],
    });
    expect(token).toContainEqual(
      expect.objectContaining({
        script: 'test:files',
        packages: ['@topos/host'],
        tests: expect.arrayContaining(['test/token.test.ts']),
      }),
    );
    for (const [file, feature] of [
      ['envelope.ts', 'run-outcome'],
      ['run-outcome.ts', 'run-outcome'],
      ['history-replay.ts', 'session-recovery'],
      ['session-adoption-queue.ts', 'session-recovery'],
      ['session-list.ts', 'session-recovery'],
    ]) {
      expect(windows(`packages/topos-host/src/${file}`)).toContainEqual({
        script: 'test:bdd',
        packages: [],
        tests: [`e2e/features/${feature}.feature`],
      });
    }
    expect(() => windows('packages/topos-host/src/unmapped.ts')).toThrow(/没有同行为用例/u);
    expect(() => windows('packages/topos-host/src/process-grant-rpc.ts')).toThrow(
      /没有同行为用例/u,
    );
    expect(() => windows('packages/topos-cli/src/commands/plugin-process-access.ts')).toThrow(
      /没有同行为用例/u,
    );
    expect(windows('packages/topos-plugin-node-api/src/data-scope.ts')).toContainEqual(
      expect.objectContaining({
        script: 'test:files',
        packages: ['@topos/plugin-runtime'],
        tests: expect.arrayContaining(['test/runtime-dependencies.test.ts']),
      }),
    );
    expect(windows('packages/topos-plugin-node-api/src/node/batch-arguments.ts')).toContainEqual({
      script: 'test:files',
      packages: ['@topos/plugin-node-api'],
      tests: ['test/node/batch-arguments.test.ts'],
    });
    expect(windows('packages/topos-plugin-runtime/src/native-capability-policy.ts')).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/plugin-runtime'],
        tests: expect.arrayContaining(['test/native-capability-gate.test.ts']),
      }),
    );
    const mixed = [
      'packages/topos-host/src/token.ts',
      'packages/topos-host/src/appearance-theme-packs-rpc.ts',
    ];
    expect(() => coreTestPlansForChanges(mixed, mixed, workspaces, false, 'win32')).toThrow(
      /没有同行为用例/u,
    );
  });

  it('Windows 跑通真实写入护栏与门禁自测', () => {
    const workspaces = loadWorkspacePackages(root);
    const windows = (file: string) =>
      coreTestPlansForChanges([file], [file], workspaces, false, 'win32');
    expect(windows('packages/topos-core/src/tools/fs-write.ts')).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining([
          'test/tools/fs-tools.test.ts',
          'test/tools/runtime-write.test.ts',
        ]),
      }),
    );
    expect(windows('packages/topos-core/src/tools/fs-read.ts')).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining(['test/tools/credential-read.test.ts']),
      }),
    );
    expect(windows('packages/topos-core/src/scope/runtime-access.ts')).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/core'],
        tests: expect.arrayContaining([
          'test/scope/runtime-access.test.ts',
          'test/tools/runtime-write.test.ts',
        ]),
      }),
    );
    expect(windows('tools/core-test-plan.mjs')).toContainEqual(
      expect.objectContaining({
        packages: ['@topos/tools'],
        tests: expect.arrayContaining(['core-test-plan.test.ts']),
      }),
    );
  });

  it('改动公共夹具时运行全部场景，拒绝未登记的场景文件', () => {
    const all = selectBdd(['package.json']);
    expect(all).toContain('e2e/features/member-workflow.feature');
    expect(selectBdd(['e2e/support/host.ts'])).toEqual(all);
    expect(() => selectBdd(['package.json', 'e2e/features/unregistered.feature'])).toThrow(
      /unregistered/u,
    );
  });
});

describe('浏览器计划与登记契约', () => {
  it('整包回退不追加浏览器计划，精确目标仍分流', () => {
    const workspaces = loadWorkspacePackages(root);
    const fallback = [{ script: 'test:coverage' as const, packages: ['@topos/app'] }];
    expect(withBrowserTestPlans(fallback, workspaces)).toEqual(fallback);
    expect(
      withBrowserTestPlans(
        [
          {
            script: 'test:files',
            packages: ['@topos/app'],
            tests: ['test/a.test.ts', 'test/b.browser.test.ts'],
          },
        ],
        workspaces,
      ),
    ).toEqual([
      { script: 'test:files', packages: ['@topos/app'], tests: ['test/a.test.ts'] },
      { script: 'test:browser', packages: ['@topos/app'], tests: ['test/b.browser.test.ts'] },
    ]);
  });

  it('所有核心登记显式提供 Windows 测试集且目标存在', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../control/rules/core-modules.json', import.meta.url), 'utf8'),
    );
    const workspaces = loadWorkspacePackages(root);
    for (const entry of manifest.vitest) {
      expect(Array.isArray(entry.windowsTests), entry.workspace).toBe(true);
      const owner = workspaces.find(({ name }) => name === entry.workspace)!;
      for (const target of [...entry.tests, ...entry.windowsTests]) {
        expect(
          existsSync(`${owner.absoluteDirectory}/${target}`),
          `${entry.workspace}/${target}`,
        ).toBe(true);
      }
    }
  });
});

it.each([
  [
    'packages/topos-app/src/features/preferences/ui/BackgroundMedia.tsx',
    'test/features/preferences/ui/wallpaper-pixels.browser.test.ts',
  ],
  [
    'packages/topos-app/src/app/shell/AppSidebar.tsx',
    'test/app/shell/sidebar-containment.browser.test.ts',
  ],
])('现存浏览器行为从精确来源 %s 接通', (source, target) => {
  const workspaces = loadWorkspacePackages(root);
  for (const platform of ['linux', 'win32']) {
    expect(
      coreTestPlansForChanges([source!], [source!], workspaces, false, platform),
    ).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: [target],
    });
  }
});
