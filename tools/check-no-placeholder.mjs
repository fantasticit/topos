#!/usr/bin/env node
/**
 * 校验：业务代码（含注释与字符串字面量）禁止占位域名 / 邮箱 / 非环回 IP:端口
 * （rules/coding-standards.md §1.8）。检测逻辑与 ESLint 规则 topos/no-placeholder-domain
 * 共用 tools/eslint-plugin-topos/placeholder-patterns.cjs，避免两处正则漂移。
 *
 * 用法：
 *   node tools/check-no-placeholder.mjs                 # 扫默认业务目录
 *   node tools/check-no-placeholder.mjs <file...>       # 只扫指定文件（lint-staged / hook 用）
 *
 * 退出码：0 通过；1 有命中。
 */
import { readFile, readdir } from 'node:fs/promises';
import { join, extname } from 'node:path';
import patterns from './eslint-plugin-topos/placeholder-patterns.cjs';

const { scanText } = patterns;

// 两个包的源码与测试。
const DEFAULT_DIRS = [
  'packages/topos-core/src',
  'packages/topos-core/test',
  'packages/topos-cli/src',
  'packages/topos-cli/test',
  'packages/topos-host/src',
  'packages/topos-host/test',
  'packages/topos-app/src',
  'packages/topos-app/test',
  'packages/topos-desktop/src',
  'packages/topos-desktop/test',
];

const SCAN_EXT = new Set(['.ts', '.tsx']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.stryker-tmp']);

async function collectFiles(paths) {
  const files = [];
  for (const p of paths) {
    const entries = await readdir(p, { withFileTypes: true }).catch(() => null);
    if (entries === null) {
      // 不是目录 → 当作单个文件（lint-staged 传入暂存文件）
      if (SCAN_EXT.has(extname(p))) {
        files.push(p);
      }
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) {
          files.push(...(await collectFiles([join(p, e.name)])));
        }
      } else if (SCAN_EXT.has(extname(e.name))) {
        files.push(join(p, e.name));
      }
    }
  }
  return files;
}

async function main() {
  const args = process.argv.slice(2);
  const targets = args.length > 0 ? args : DEFAULT_DIRS;
  const files = await collectFiles(targets);
  const violations = [];

  for (const file of files) {
    const text = await readFile(file, 'utf8').catch(() => '');
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      for (const hit of scanText(lines[i])) {
        violations.push(`${file}:${i + 1}  ${hit.hint}  「${hit.match}」  ${lines[i].trim()}`);
      }
    }
  }

  if (violations.length > 0) {
    process.stderr.write(
      '✖ 检测到占位域名 / 邮箱 / 非环回 IP:端口（违反 rules/coding-standards.md §1.8）：\n',
    );
    for (const v of violations) {
      process.stderr.write(`  ${v}\n`);
    }
    process.stderr.write(
      `\n共 ${violations.length} 处。本机用 127.0.0.1 / localhost；非本机域名 / 端点用字面量 ip:port；邮箱用 ***@***。\n`,
    );
    process.exit(1);
  }

  process.stderr.write('✓ 未发现占位域名 / 邮箱 / 非环回 IP:端口。\n');
}

void main();
