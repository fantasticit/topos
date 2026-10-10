/**
 * 平台五包的**测试树**不得依赖官方插件（总体设计 §20.1：平台单元测试只用仓外合成夹具，
 * 官方插件的契约与接线用例住在插件包或本验收包里）。
 *
 * 两类依赖都算：
 *
 * - 读取发行清单 `distribution/topos-plugin-bundles.json`——平台用例的行为随官方插件在不在
 *   清单里而变，删一个插件或清空清单就会让平台用例变红（删包终验实测撞到过）；
 * - import 任何带 `toposPlugin` manifest 的 workspace 包——含 `import type`、动态 import、
 *   `require` 与 `vi.mock`。带 manifest 的包名单从 `packages/*\/package.json` 动态生成，不手写。
 *
 * App 的测试树有一批存量（导入插件的 wire 与浏览器入口），由并行进行中的 App 迁移收走；在此
 * 之前它们登记在 `KNOWN_APP_DEBT` 里。**这张表只许缩短**：新增违规当场红，表里的文件不再违规
 * 时同样红，逼着把那一行删掉。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PLATFORM_TEST_TREES = [
  'packages/topos-core/test',
  'packages/topos-host/test',
  'packages/topos-app/test',
  'packages/topos-cli/test',
  'packages/topos-desktop/test',
] as const;
const BUNDLES_FILE_NAME = 'topos-plugin-bundles';
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx']);
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.mock\s*\(\s*)['"]([^'"]+)['"]/gu;

const KNOWN_APP_DEBT = [
  'packages/topos-app/test/agent-builder-modal.fixture.tsx',
  'packages/topos-app/test/app/bootstrap/first-paint-seed.test.tsx',
  'packages/topos-app/test/assets/pets/builtin-atlas.test.ts',
  'packages/topos-app/test/desktop-pet-video.fixture.tsx',
  'packages/topos-app/test/features/conversation/model/active-dock-activity.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/conversation-work-tree.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/team-activity-data.test.ts',
  'packages/topos-app/test/features/conversation/model/activity/team-dag-geometry.test.ts',
  'packages/topos-app/test/features/conversation/model/desktop-pet-catalog.test.ts',
  'packages/topos-app/test/features/conversation/ui/active-dock-activity-panel.test.tsx',
  'packages/topos-app/test/features/conversation/ui/activity/background-in-both-panels.test.tsx',
  'packages/topos-app/test/features/conversation/ui/composer/desktop-pet-webgl.browser.test.ts',
  'packages/topos-app/test/features/conversation/ui/composer/desktop-pet.test.tsx',
  'packages/topos-app/test/features/conversation/ui/composer/standalone-desktop-pet.test.tsx',
  'packages/topos-app/test/features/conversation/ui/member-failure-reason.test.tsx',
  'packages/topos-app/test/features/conversation/ui/team-activity-panel.test.tsx',
  'packages/topos-app/test/fixtures/member-wire.ts',
  'packages/topos-app/test/integration/appearance-sync.test.ts',
  'packages/topos-app/test/integration/team-activity-wire.test.tsx',
  'packages/topos-app/test/integration/work-tree.test.ts',
  'packages/topos-app/test/package/desktop-pet-engine-ownership.test.ts',
  'packages/topos-app/test/platform/desktop/standalone-pet-window.test.ts',
] as const;

/** 带 `toposPlugin` manifest 的 workspace 包名。 */
function manifestPackageNames(): readonly string[] {
  const packagesRoot = path.join(WORKSPACE_ROOT, 'packages');
  return readdirSync(packagesRoot, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) {
      return [];
    }
    try {
      const json = JSON.parse(
        readFileSync(path.join(packagesRoot, entry.name, 'package.json'), 'utf8'),
      ) as { name?: unknown; toposPlugin?: unknown };
      return typeof json.name === 'string' &&
        typeof json.toposPlugin === 'object' &&
        json.toposPlugin !== null
        ? [json.name]
        : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  });
}

function sourceFilesIn(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sourceFilesIn(target);
    }
    return entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name)) ? [target] : [];
  });
}

interface TestTreeViolation {
  readonly file: string;
  readonly reason: string;
}

/** 一份测试源码里违反隔离的依赖。 */
function violationsIn(
  file: string,
  text: string,
  pluginPackages: readonly string[],
): readonly TestTreeViolation[] {
  const found: TestTreeViolation[] = [];
  if (text.includes(BUNDLES_FILE_NAME)) {
    found.push({ file, reason: `读取发行清单 ${BUNDLES_FILE_NAME}.json` });
  }
  for (const match of text.matchAll(SPECIFIER)) {
    const specifier = match[1] ?? '';
    const owner = pluginPackages.find(
      (name) => specifier === name || specifier.startsWith(`${name}/`),
    );
    if (owner !== undefined) {
      found.push({ file, reason: `import ${specifier}（${owner} 带 toposPlugin manifest）` });
    }
  }
  return found;
}

function platformTestTreeViolations(): readonly TestTreeViolation[] {
  const pluginPackages = manifestPackageNames();
  return PLATFORM_TEST_TREES.flatMap((tree) =>
    sourceFilesIn(path.join(WORKSPACE_ROOT, tree)).flatMap((absolute) =>
      violationsIn(
        path.relative(WORKSPACE_ROOT, absolute).replaceAll('\\', '/'),
        readFileSync(absolute, 'utf8'),
        pluginPackages,
      ),
    ),
  );
}

describe('平台五包测试树与官方插件隔离', () => {
  it('不读取发行清单、不 import 带 manifest 的插件包（App 存量除外）', () => {
    const debt = new Set<string>(KNOWN_APP_DEBT);
    const fresh = platformTestTreeViolations().filter((violation) => !debt.has(violation.file));
    expect(fresh).toEqual([]);
  });

  it('App 存量表只许缩短：表里每个文件都仍在违规', () => {
    const violating = new Set(platformTestTreeViolations().map((violation) => violation.file));
    expect(KNOWN_APP_DEBT.filter((file) => !violating.has(file))).toEqual([]);
  });

  it('判据认得出各种 import 形态与清单读取，不误伤平台 API 包', () => {
    const plugins = ['@fixture/plugin-alpha'];
    const sample = [
      "import alpha from '@fixture/plugin-alpha';",
      "import type { Beta } from '@fixture/plugin-alpha/wire';",
      "const lazy = await import('@fixture/plugin-alpha/node');",
      "vi.mock('@fixture/plugin-alpha', () => ({}));",
      "require('@fixture/plugin-alpha');",
      "import '@fixture/plugin-alpha/side-effect';",
      "readFileSync(path.join(root, 'distribution', 'topos-plugin-bundles.json'));",
      "import { contract } from '@fixture/plugin-alpha-contract';",
      "import { parse } from '@topos/plugin-contract';",
    ].join('\n');
    expect(violationsIn('sample.ts', sample, plugins).map((one) => one.reason)).toHaveLength(7);
    expect(violationsIn('clean.ts', "import { x } from '@topos/core';", plugins)).toEqual([]);
  });

  it('带 manifest 的包名单非空，且不含平台 API 包', () => {
    const names = manifestPackageNames();
    expect(names.length).toBeGreaterThan(0);
    for (const platform of [
      '@topos/plugin-contract',
      '@topos/plugin-runtime',
      '@topos/plugin-node-api',
      '@topos/plugin-ui-api',
    ]) {
      expect(names).not.toContain(platform);
    }
  });
});
