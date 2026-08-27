#!/usr/bin/env node
/**
 * 统一校验脚本（被 husky / Claude / Kiro hook、CI、人工共用）。
 * 对目标文件执行：ESLint（含代码风格 11 条 + 复杂度）+ 占位内容检查。
 *
 * 用法：
 *   node tools/verify-files.mjs                 # 默认校验工作区已改动的文件
 *   node tools/verify-files.mjs <file...>       # 校验指定文件（hook 用）
 *
 * 退出码：0 通过；1 有问题（agent / 提交应据此阻断）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, extname } from 'node:path';

import { isSkillAsset } from './lint-scope.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const eslintCli = resolve(repoRoot, 'node_modules', 'eslint', 'bin', 'eslint.js');

function gitChangedFiles() {
  const out = spawnSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' });
  if (out.status !== 0) {
    return [];
  }
  return out.stdout
    .split('\n')
    .map((l) => l.slice(3).trim()) // 去掉状态前缀
    .filter(Boolean)
    .map((p) => (p.includes(' -> ') ? p.split(' -> ')[1] : p)); // 处理 rename
}

const LINT_EXT = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js']);
// 占位内容检查范围：两个包的源码与测试（与 lint-staged glob、check-no-placeholder 默认目录一致）。
// 数据库禁外键那一档没有搬过来——Topos 没有数据库。
const isPlaceholderScope = (f) =>
  /^packages\/[^/]+\/(?:src|test)\//.test(f) && (extname(f) === '.ts' || extname(f) === '.tsx');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: repoRoot, stdio: 'inherit' });
  return r.status ?? 1;
}

function main() {
  const argv = process.argv.slice(2);
  const candidates = (argv.length > 0 ? argv : gitChangedFiles())
    .map((f) => f.replace(`${repoRoot}/`, ''))
    .filter((f) => existsSync(resolve(repoRoot, f)));

  const lintTargets = candidates.filter((f) => LINT_EXT.has(extname(f)) && !isSkillAsset(f));
  const placeholderTargets = candidates.filter(isPlaceholderScope);

  if (lintTargets.length === 0 && placeholderTargets.length === 0) {
    process.stderr.write('verify-files: 无需校验的目标文件。\n');
    return 0;
  }

  let failed = 0;

  if (lintTargets.length > 0) {
    process.stderr.write(`verify-files: ESLint 校验 ${lintTargets.length} 个文件…\n`);
    if (run(process.execPath, [eslintCli, '--max-warnings=0', ...lintTargets]) !== 0) {
      failed = 1;
    }
  }

  if (placeholderTargets.length > 0) {
    process.stderr.write(`verify-files: 占位内容校验 ${placeholderTargets.length} 个文件…\n`);
    if (run('node', ['tools/check-no-placeholder.mjs', ...placeholderTargets]) !== 0) {
      failed = 1;
    }
  }

  if (failed !== 0) {
    process.stderr.write(
      '\n✖ verify-files 未通过：请修复上述问题（规范见 rules/coding-standards.md）。\n',
    );
  }
  return failed;
}

process.exit(main());
