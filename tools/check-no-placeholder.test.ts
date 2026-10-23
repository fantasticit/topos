/**
 * 禁占位内容那道闸的**覆盖面**：扫描根不许漏掉任何一个包。
 *
 * 这条用例守的是一笔真账。默认扫描根从前是一张手抄的名单（core / cli / host / app /
 * desktop 五个包），而仓库后来增长到二十个包——包括 `@topos/plugin-mcp` 在内的新增包
 * 大多不在名单上。它的失效形态**完全无声**：
 *
 *  - 那些包的 `.eslintrc.cjs` 确实开着 `topos/no-placeholder-domain`，看上去有人守；
 *  - 但 `control/rules/coding-standards.md` 说的是**双重落地**，脚本那一半的职责恰恰是
 *    捕获 `eslint-disable` 绕过的场景。名单漏了包，"双重"当场只剩一重，
 *    而漏的那天没有任何一处会红、也没有任何一处会说。
 *
 * 判据因此不是"当前仓库扫不扫得干净"（今天恰好是干净的，那是运气不是门禁），
 * 而是**扫描根与磁盘上真实存在的包一一对得上**。有人把它改回一张手抄名单，这条当场红。
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { defaultScanDirs } from './check-no-placeholder.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 磁盘上真实存在的那些包。 */
function packageNames(): readonly string[] {
  return readdirSync(path.join(repoRoot, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

describe('禁占位内容：扫描根覆盖每一个包', () => {
  test('每个包的 src 与 test，只要存在就在扫描根里——一个都不许漏', () => {
    const dirs = new Set(defaultScanDirs());

    const missing = packageNames().flatMap((name) =>
      ['src', 'test']
        .map((tree) => `packages/${name}/${tree}`)
        .filter((relative) => existsSync(path.join(repoRoot, relative)) && !dirs.has(relative)),
    );

    expect(missing).toEqual([]);
  });

  test('扫描根里没有一条指向不存在的目录——名单里的死路等于假的覆盖面', () => {
    const dangling = defaultScanDirs().filter(
      (relative) => !existsSync(path.join(repoRoot, relative)),
    );

    expect(dangling).toEqual([]);
  });

  /**
   * **`assets/` 不在扫描面里，这是刻意的**：`packages/topos-experts/assets/` 与各包的
   * `assets/skills/` 是逐字照抄进来的第三方正文（判据在 `lint-scope.mjs` 的
   * `isSkillAsset`）。拿本仓的规矩去审别人的文字，报出来的都是不该由我们处理的问题。
   */
  test('只扫 src 与 test 两棵树，照抄进来的资产不在内', () => {
    const outside = defaultScanDirs().filter(
      (relative) => !/^packages\/[^/]+\/(?:src|test)$/.test(relative),
    );

    expect(outside).toEqual([]);
  });
});
