/**
 * 「旧布局迁移」模块的显式放行与它的四条约束（用户裁决 2026-10-17）。
 *
 * 放行范围：插件 `src` 下文件名匹配 `*legacy-migration*.ts` 的模块，可以出现旧布局字面量
 * （`users` / `workspaces` / `sessions-v2`）与对家目录根的旧路径拼接。放行换四条约束：
 * 1. 模块头注释写明迁移的「来源」与「目标」落点；
 * 2. 同包必须有迁移入口（`src/migrate.ts` 或 `src/node/migrate.ts`，按完整相对路径匹配）且确实 import
 *    了该模块；入口不得 re-export 它；除入口与其测试外任何文件不得引用；
 * 3. 同包 `test/` 下必须有对应的迁移测试 `<模块名>.test.ts`，引用该模块；
 * 4. 该测试至少有一条 it / test 含 expect。
 * 不属于这一类的文件出现旧布局字面量照旧判红。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { CODE_EXTENSIONS, filesIn, relativeToRoot, stripComments } from './workspace.js';
import type { PluginPackage } from './workspace.js';

export const LEGACY_MIGRATION_FILE = /legacy-migration[^/\\]*\.ts$/u;
/** 同包唯一允许 import 迁移模块的入口：相对插件包根的完整路径，不按文件名匹配。 */
export const MIGRATION_ENTRY_FILE = /^src\/(?:node\/)?migrate\.ts$/u;

const REEXPORT =
  /export\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/gu;
const SPECIFIER = /(?:from\s*|import\s*\(\s*|import\s+|require\(\s*)(['"])([^'"\n]+)\1/gu;

export const isLegacyMigrationModule = (file: string): boolean => LEGACY_MIGRATION_FILE.test(file);

const matchesBase = (specifier: string, base: string): boolean => {
  const spec = specifier.replace(/\.[cm]?[jt]sx?$/u, '');
  return spec === base || spec.endsWith(`/${base}`);
};

const baseOf = (file: string): string => path.basename(file).replace(/\.[cm]?tsx?$/u, '');

/** 头注释（文件开头第一段块注释）里是否同时写明来源与目标。 */
export function headerNamesSourceAndTarget(code: string): boolean {
  const header = /^\s*(?:\/\/[^\n]*\n\s*)*\/\*([\s\S]*?)\*\//u.exec(code)?.[1] ?? '';
  return /来源/u.test(header) && /目标/u.test(header);
}

/** 一段源码里指向迁移模块（按基名）的 import / export-from / 动态 import 说明符。 */
export function referencesModule(code: string, base: string): boolean {
  return [...code.matchAll(SPECIFIER)].some((match) => matchesBase(match[2] ?? '', base));
}

/** 一段源码里是否 re-export 了迁移模块（`export * from` / `export { … } from`）。 */
export function reexportsModule(code: string, base: string): boolean {
  return [...code.matchAll(REEXPORT)].some((match) => matchesBase(match[2] ?? '', base));
}

/** 测试里是否至少有一条 it / test 的区段含 expect。 */
export function hasAssertingCase(code: string): boolean {
  const starts = [...code.matchAll(/\b(?:it|test)(?:\.\w+)*\s*\(/gu)].map((m) => m.index ?? 0);
  return starts.some((start, i) =>
    /\bexpect\s*[(.]/u.test(code.slice(start, starts[i + 1] ?? code.length)),
  );
}

function isAllowedImporter(file: string, plugin: PluginPackage): boolean {
  const relative = path.relative(plugin.root, file).replaceAll('\\', '/');
  if (relative.startsWith('test/')) {
    return /(?:migrate|legacy-migration)[^/]*\.test\.tsx?$/u.test(relative);
  }
  return MIGRATION_ENTRY_FILE.test(relative);
}

function entryViolations(plugin: PluginPackage, name: string, base: string): readonly string[] {
  const entries = ['src/migrate.ts', 'src/node/migrate.ts']
    .map((relative) => path.join(plugin.root, relative))
    .filter((file) => existsSync(file));
  if (entries.length === 0) {
    return [`${name}: 同包缺少迁移入口 src/migrate.ts 或 src/node/migrate.ts`];
  }
  const codes = entries.map((file) => stripComments(readFileSync(file, 'utf8')));
  const out: string[] = [];
  if (!codes.some((code) => referencesModule(code, base))) {
    out.push(`${name}: 迁移入口没有 import 该模块`);
  }
  if (codes.some((code) => reexportsModule(code, base))) {
    out.push(`${name}: 迁移入口不得 re-export 该模块`);
  }
  return out;
}

/** 对一个插件包做四条约束的检查，返回人读的违规列表。 */
export function migrationViolations(plugin: PluginPackage): readonly string[] {
  const all = ['src', 'test'].flatMap((dir) =>
    filesIn(path.join(plugin.root, dir), CODE_EXTENSIONS),
  );
  const modules = filesIn(path.join(plugin.root, 'src'), CODE_EXTENSIONS).filter(
    isLegacyMigrationModule,
  );
  return modules.flatMap((module) => {
    const name = relativeToRoot(module);
    const base = baseOf(module);
    const out: string[] = [];
    if (!headerNamesSourceAndTarget(readFileSync(module, 'utf8'))) {
      out.push(`${name}: 头注释未写明迁移的来源与目标落点`);
    }
    out.push(...entryViolations(plugin, name, base));
    for (const other of all) {
      if (other !== module && !isAllowedImporter(other, plugin)) {
        if (referencesModule(readFileSync(other, 'utf8'), base)) {
          out.push(`${name}: 被非迁移入口引用 ${relativeToRoot(other)}`);
        }
      }
    }
    const testFile = all.find(
      (file) =>
        path.relative(plugin.root, file).startsWith('test') &&
        path.basename(file).replace(/\.tsx?$/u, '') === `${base}.test`,
    );
    if (testFile === undefined || !existsSync(testFile)) {
      out.push(`${name}: 同包缺少对应的迁移测试 ${base}.test.ts`);
    } else {
      const code = stripComments(readFileSync(testFile, 'utf8'));
      if (!referencesModule(code, base)) {
        out.push(`${name}: 迁移测试 ${relativeToRoot(testFile)} 没有引用该模块`);
      }
      if (!hasAssertingCase(code)) {
        out.push(`${name}: 迁移测试 ${relativeToRoot(testFile)} 没有含 expect 的 it / test`);
      }
    }
    return out;
  });
}
