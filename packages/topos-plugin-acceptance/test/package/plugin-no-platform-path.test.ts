/**
 * 插件类包不得按路径字面量伸进平台五包（core / app / host / cli / desktop）的内部。
 *
 * 起因：技能插件的浏览器用例曾按 `../topos-app/src/shared/theme/*.css` 读宿主的样式文件，
 * 插件的测试结果于是随 app 内部文件的改名而变，插件包也就不再独立。
 *
 * 判定：对**插件包**的 `src/`、`test/` 代码文件，以及包根下全部代码文件
 * （`*.config.*`、`*.workspace.*` 等），**去掉注释之后**出现 `topos-(core|app|host|cli|desktop)/(src|test)` 或
 * `../topos-(core|app|host|cli|desktop)` 字面量就报错。注释里写「源头：packages/topos-core/test/…」
 * 是出处说明，不算依赖。
 *
 * **谁是插件包**：以 `package.json` 里的 `toposPlugin` manifest 为准（与发行清单
 * `distribution/topos-plugin-bundles.json` 登记的包逐一对账，见自检用例），而不是按包名前缀猜。
 * `topos-plugin-runtime` / `-contract` / `-node-api` / `-ui-api` / `-acceptance` 是平台侧的插件
 * 基础设施，没有 manifest，不在扫描范围，它们本来就是平台的一部分。
 *
 * 放行只有一张显式的表，每一条都必须「仍然命中」，没命中了就要从表里删掉：
 *
 * - `DEV_ALIAS_CONFIGS`：各包 vitest 配置里把 `@topos/core/*` 等指到 core `src` 的开发期别名，
 *   这是仓库既定约定（配置里写明「跨包一律指到对方的 src，不是 dist」），另含 `@core` 仅供用例的
 *   包内别名与覆盖率排除项。
 *
 * 存量越界（团队卡片用例读 app 的 tokens.css、上下文用例读 core 的 derive.ts）已在引入本门禁时
 * 修掉，没有留豁免。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PACKAGES_ROOT = path.join(WORKSPACE_ROOT, 'packages');
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.js']);
const PLATFORM_PATH =
  /topos-(?:core|app|host|cli|desktop)\/(?:src|test)|\.\.\/topos-(?:core|app|host|cli|desktop)/gu;
const PLATFORM_PACKAGE_NAME = /@topos\/(?:app|host|cli|desktop)(?![\w-])/u;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'coverage', '.turbo']);

/** 开发期别名约定：这些配置文件里指向 core 的路径是既定做法。 */
const DEV_ALIAS_CONFIGS: readonly string[] = [
  'topos-plugin-app-theme',
  'topos-plugin-artifact',
  'topos-plugin-automation',
  'topos-plugin-context',
  'topos-plugin-document-render',
  'topos-plugin-external-agent',
  'topos-plugin-image-generation',
  'topos-plugin-image-understanding',
  'topos-plugin-mcp',
  'topos-plugin-memory',
  'topos-plugin-skill',
  'topos-plugin-subagent',
  'topos-plugin-team',
  'topos-plugin-trajectory',
  'topos-plugin-web',
  'topos-plugin-wiki',
  'topos-plugin-work',
  'topos-plugin-workflow',
].map((pkg) => `packages/${pkg}/vitest.config.ts`);

/**
 * 去掉 `//` 与 `/* *\/` 注释，字符串与模板字面量里的 `//` 原样保留。
 *
 * **已知限制**：不识别正则字面量。正则里若含引号或 `//`，可能把后面的代码误当字符串或注释吞掉
 * （漏报，不会误报）。本仓插件包里目前没有这样的文件；真撞上了就把那个正则抽成 `new RegExp(...)`。
 */
export function stripComments(source: string): string {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const ch = source[index]!;
    const next = source[index + 1];
    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let end = index + 1;
      while (end < source.length && source[end] !== ch) {
        end += source[end] === '\\' ? 2 : 1;
      }
      out += source.slice(index, end + 1);
      index = end + 1;
    } else {
      out += ch;
      index += 1;
    }
  }
  return out;
}

function codeFilesIn(directory: string): readonly string[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED_DIRS.has(entry.name)) {
      return [];
    }
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return codeFilesIn(target);
    }
    return CODE_EXTENSIONS.has(path.extname(entry.name)) ? [target] : [];
  });
}

function scannedFiles(): readonly string[] {
  return pluginPackageDirs().flatMap((root) => {
    const rootFiles = readdirSync(root, { withFileTypes: true })
      .filter((file) => file.isFile() && CODE_EXTENSIONS.has(path.extname(file.name)))
      .map((file) => path.join(root, file.name));
    return [
      ...codeFilesIn(path.join(root, 'src')),
      ...codeFilesIn(path.join(root, 'test')),
      ...rootFiles,
    ];
  });
}

function hitsIn(file: string): readonly string[] {
  const code = stripComments(readFileSync(file, 'utf8'));
  return [...code.matchAll(PLATFORM_PATH)].map((match) => match[0]);
}

/** 去掉注释后的 `@topos/(app|host|cli|desktop)` 包名引用（import、动态 import、字符串都算）。 */
function packageNameHitsIn(file: string): readonly string[] {
  const hit = PLATFORM_PACKAGE_NAME.exec(stripComments(readFileSync(file, 'utf8')));
  return hit === null ? [] : [hit[0]];
}

/** 带 `toposPlugin` manifest 的包目录（插件包的权威定义）。 */
function pluginPackageDirs(): readonly string[] {
  return readdirSync(PACKAGES_ROOT)
    .map((name) => path.join(PACKAGES_ROOT, name))
    .filter((root) => {
      const manifest = path.join(root, 'package.json');
      if (!statSync(root).isDirectory() || !existsSync(manifest)) {
        return false;
      }
      const json = JSON.parse(readFileSync(manifest, 'utf8')) as { toposPlugin?: unknown };
      return typeof json.toposPlugin === 'object' && json.toposPlugin !== null;
    });
}

/** 发行清单里登记的包名（全部 profile 之并）。 */
function bundledPackageNames(): ReadonlySet<string> {
  const policy = JSON.parse(
    readFileSync(path.join(WORKSPACE_ROOT, 'distribution/topos-plugin-bundles.json'), 'utf8'),
  ) as { profiles: Record<string, { plugins: readonly { package: string }[] }> };
  return new Set(
    Object.values(policy.profiles).flatMap((profile) => profile.plugins.map((one) => one.package)),
  );
}

/** `package.json` 三类依赖里声明的平台包（core 除外：core 是插件的公开地基）。 */
function declaredPlatformDeps(manifest: string): readonly string[] {
  const json = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>;
  return ['dependencies', 'devDependencies', 'peerDependencies'].flatMap((field) =>
    Object.keys((json[field] ?? {}) as Record<string, unknown>).filter((name) =>
      PLATFORM_PACKAGE_NAME.test(name),
    ),
  );
}

const relative = (file: string): string =>
  path.relative(WORKSPACE_ROOT, file).replaceAll('\\', '/');

describe('插件类包不按路径字面量依赖平台包内部', () => {
  it('去掉注释后，除开发期别名登记表外没有任何越界路径', () => {
    const allowed = new Set(DEV_ALIAS_CONFIGS);
    const offenders = scannedFiles()
      .filter((file) => hitsIn(file).length > 0 && !allowed.has(relative(file)))
      .map(relative);
    expect(offenders).toEqual([]);
  });

  it('开发期别名登记表每一条都仍然命中', () => {
    const stale = DEV_ALIAS_CONFIGS.filter(
      (file) =>
        !existsSync(path.join(WORKSPACE_ROOT, file)) ||
        hitsIn(path.join(WORKSPACE_ROOT, file)).length === 0,
    );
    expect(stale).toEqual([]);
  });

  it('代码里不出现 @topos/(app|host|cli|desktop) 的包名引用', () => {
    const offenders = scannedFiles()
      .filter((file) => packageNameHitsIn(file).length > 0)
      .map(relative);
    expect(offenders).toEqual([]);
  });

  it('package.json 不依赖 @topos/(app|host|cli|desktop)', () => {
    const offenders = pluginPackageDirs().flatMap((root) =>
      declaredPlatformDeps(path.join(root, 'package.json')).map(
        (name) => `${relative(root)}: ${name}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('发行清单登记的每个插件包都在扫描范围内，平台侧基础设施包都不在', () => {
    const scanned = new Set(
      pluginPackageDirs().map(
        (root) =>
          (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string })
            .name,
      ),
    );
    expect([...bundledPackageNames()].filter((name) => !scanned.has(name))).toEqual([]);
    for (const infra of [
      '@topos/plugin-runtime',
      '@topos/plugin-contract',
      '@topos/plugin-node-api',
      '@topos/plugin-ui-api',
      '@topos/plugin-acceptance',
    ]) {
      expect(scanned.has(infra)).toBe(false);
    }
  });

  it('开发期别名豁免只给配置文件，不给 src / test', () => {
    expect(DEV_ALIAS_CONFIGS.every((file) => /\/vitest\.config\.ts$/u.test(file))).toBe(true);
  });

  it('剥注释保留字符串里的路径、丢掉注释里的路径', () => {
    expect(stripComments("// ../topos-app/src\nconst a = '../topos-app/src';")).toContain(
      "'../topos-app/src'",
    );
    expect(stripComments('/* topos-core/src */ x')).not.toContain('topos-core');
  });
});
