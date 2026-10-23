#!/usr/bin/env node
/**
 * 校验：业务代码（含注释与字符串字面量）禁止占位域名 / 邮箱 / 非环回 IP:端口
 * （control/rules/coding-standards.md §1.8）。检测逻辑与 ESLint 规则 topos/no-placeholder-domain
 * 共用 tools/eslint-plugin-topos/placeholder-patterns.cjs，避免两处正则漂移。
 *
 * 用法：
 *   node tools/check-no-placeholder.mjs                 # 扫默认业务目录
 *   node tools/check-no-placeholder.mjs <file...>       # 只扫指定文件（lint-staged / hook 用）
 *
 * 退出码：0 通过；1 有命中。
 */
import { readFile, readdir } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import patterns from './eslint-plugin-topos/placeholder-patterns.cjs';

const { scanText } = patterns;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 每个包里要扫的两棵树。资产（`assets/`）不在内——那里有照抄进来的第三方正文。 */
const SCANNED_TREES = ['src', 'test'];

/**
 * 默认扫描根：**当场枚举 `packages/` 下的每一个包**，而不是手抄一张名单。
 *
 * 从前这里写死了 core / cli / host / app / desktop 五个包，于是每加一个包就漏一个，
 * 而漏掉的那天没有任何一处会红。`@topos/plugin-wiki` 就是这么漏的：它的
 * `.eslintrc.cjs` 开着 `topos/no-placeholder-domain`，但**本脚本那一半的职责是捕获
 * `eslint-disable` 绕过的场景**——名单漏了它，"双重落地"当场只剩一重，而两处都不报错。
 *
 * 枚举的范围与 `lint-staged.config.mjs` 那条 `{src,test}` 的 glob 以及
 * `verify-files.mjs` 的 `isPlaceholderScope` **三处一致**。这一致性由
 * `check-no-placeholder.test.ts` 守着。
 */
export function defaultScanDirs() {
  return readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => SCANNED_TREES.map((tree) => `packages/${entry.name}/${tree}`))
    .filter((relative) => existsSync(join(repoRoot, relative)));
}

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
  const targets = args.length > 0 ? args : defaultScanDirs();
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
      '✖ 检测到占位域名 / 邮箱 / 非环回 IP:端口（违反 control/rules/coding-standards.md §1.8）：\n',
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

/*
 * **被当作命令跑时才动手。** 用例要 import `defaultScanDirs` 去核对扫描根，而
 * 顶层直接 `void main()` 的话，一次 import 就会顺带扫一遍全仓、还可能 `process.exit`
 * ——用例进程当场被它带走。判据取 argv[1]：钩子与 npm 脚本走的都是这条路。
 */
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
