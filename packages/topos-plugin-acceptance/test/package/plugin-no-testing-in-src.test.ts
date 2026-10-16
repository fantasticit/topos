/**
 * `@topos/core/testing` 不得进产线（openspec/changes/topos-core-testing-surface design §4-2）。
 *
 * 它是仓内测试夹具：带临时目录、假传输层、真实本地接缝工厂的再导出，随便哪个 `src/` 一旦引了它，
 * 「接缝的具体化只发生在组合根」这条口径就在产线里破了洞，且夹具行为一改产线跟着变。
 * 这一道跨包扫描覆盖 `packages/*\/src/**`（含 host / cli / app / desktop 与全部插件），
 * 不吃 ESLint 配置——自带 `no-restricted-imports` 的包会整块替换共享配置，那一道有缝，这一道没有。
 *
 * 允许出现的地方只有 `packages/*\/test/**` 与 vitest / tsconfig 的别名行，它们都不在扫描范围内。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx']);
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'coverage']);
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.mock\s*\(\s*)['"]([^'"]+)['"]/gu;
/** 包名子路径，或绕过包名直指 core 的 testing 源码 / 产物目录。 */
const TESTING_SPECIFIER =
  /^@topos\/core\/testing(?:\/|$)|(?:^|\/)topos-core\/(?:src|dist)\/testing(?:\/|$)/u;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

function sourceFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(full);
    }
    return SOURCE_EXTENSIONS.has(path.extname(entry.name)) ? [full] : [];
  });
}

function productionSourceTrees(): readonly string[] {
  const packagesRoot = path.join(WORKSPACE_ROOT, 'packages');
  return readdirSync(packagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(packagesRoot, entry.name, 'src'))
    .filter((tree) => {
      try {
        return readdirSync(tree).length > 0;
      } catch {
        return false;
      }
    });
}

/** 一段源码里指向 testing 面的模块说明符。 */
function testingSpecifiersIn(source: string): readonly string[] {
  return [...stripComments(source).matchAll(SPECIFIER)]
    .map((match) => match[1] ?? '')
    .filter((specifier) => TESTING_SPECIFIER.test(specifier));
}

describe('产线 src 不得引用 @topos/core/testing', () => {
  const files = productionSourceTrees().flatMap(sourceFiles);

  it('扫描有效：覆盖到多个包的 src，且文件数可观', () => {
    expect(productionSourceTrees().length).toBeGreaterThanOrEqual(10);
    expect(files.length).toBeGreaterThan(500);
    expect(
      files.some((file) => file.includes(`${path.sep}topos-core${path.sep}src${path.sep}`)),
    ).toBe(true);
  });

  it('packages/*/src 下没有任何文件 import 它', () => {
    const offenders = files
      .filter((file) => testingSpecifiersIn(readFileSync(file, 'utf8')).length > 0)
      .map((file) => path.relative(WORKSPACE_ROOT, file));

    expect(offenders).toEqual([]);
  });

  it.each([
    ["import { makeAgentFixture } from '@topos/core/testing';"],
    ["export * from '@topos/core/testing/extra';"],
    ["const m = await import('@topos/core/testing');"],
    ["const m = require('@topos/core/testing');"],
    ["vi.mock('@topos/core/testing', () => ({}));"],
    ["import { x } from '../../topos-core/src/testing/index.js';"],
    ["import { x } from '../topos-core/dist/testing/index.js';"],
  ])('自检：合成的引用必红 —— %s', (code) => {
    expect(testingSpecifiersIn(code)).toHaveLength(1);
  });

  it.each([
    ["import { x } from '@topos/core';"],
    ["import { x } from '@topos/core/protocol';"],
    ["import { x } from '@topos/core/testing-tools';"],
    ["// import { x } from '@topos/core/testing';"],
    ['/* import { x } from "@topos/core/testing"; */'],
  ])('自检：相邻或被注释掉的写法不误伤 —— %s', (code) => {
    expect(testingSpecifiersIn(code)).toEqual([]);
  });
});
