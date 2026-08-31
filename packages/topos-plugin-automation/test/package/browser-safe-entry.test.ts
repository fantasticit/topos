import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * **`.` 入口那一半必须是浏览器安全的——这是第二道，不是唯一一道。**
 *
 * 第一道是 `.eslintrc.cjs` 里那三条 `no-restricted-imports`。之所以还要这一份：
 * **那份配置本身可以被改掉**，而改掉之后没有任何东西会红。core 的
 * `test/protocol/no-node-dependency.test.ts` 出于一模一样的理由存在（它的文件头写着
 * 「ESLint 的 no-restricted-imports 管不到动态 import / require 与 Buffer 全局，
 * 故另有静态扫描测试兜底」），本份照它办。
 *
 * ## 为什么这件事值得两道
 *
 * 坏掉的时候**不报错**：`@topos/app` 由 Vite 打包，`node:fs` 会被 externalize，
 * 一路编译通过，等到运行时才炸在用户屏幕上。"编译过"证明不了浏览器安全
 * （`design.md` §3 记着这条——初稿曾把"app 能编译过"当成证明）。
 *
 * ## 扫的是什么
 *
 * `src/` 整棵，**除了 `src/node/`**：后者是刻意放 Node 那一半的地方，由 `./node`
 * 子入口转出，webview 永远引不到它。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const nodeHalf = path.join(srcRoot, 'node');

function browserHalfFiles(dir: string): readonly string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full !== nodeHalf) {
        out.push(...browserHalfFiles(full));
      }
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** 说明符长什么样——`import x from 'y'`、`export … from 'y'`、`import('y')` 三种都要认。 */
const SPECIFIER = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** 这一行是不是纯类型导入（`import type` / `export type`）。类型编译后整条擦除。 */
const TYPE_ONLY = /^\s*(?:import|export)\s+type\s/;

function offendersIn(file: string): readonly string[] {
  const text = readFileSync(file, 'utf8');
  const bad: string[] = [];
  for (const line of text.split('\n')) {
    if (TYPE_ONLY.test(line)) {
      continue;
    }
    for (const match of line.matchAll(SPECIFIER)) {
      const specifier = match[1] ?? '';
      if (specifier.startsWith('node:') || specifier === '@topos/core') {
        bad.push(`${path.relative(packageRoot, file)} → ${specifier}`);
      }
    }
  }
  return bad;
}

describe('`.` 入口保持浏览器安全', () => {
  it('这一半里没有 node: 内置，也没有对 @topos/core 根入口的值导入', () => {
    const files = browserHalfFiles(srcRoot);

    /*
     * **先断言真的扫到了文件。** 少了这一条，有人把 `src/` 挪个位置、或者上面那个
     * 递归写坏了返回空数组，这条用例照样绿——一条扫不到任何东西的扫描与不存在
     * 没有区别（core 的 `browser-safe-entries.test.ts` 也是这么钉的）。
     */
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap(offendersIn)).toEqual([]);
  });

  it('`src/node/` 不在扫描范围里——那一半本来就该碰文件系统', () => {
    /*
     * 反过来钉一次：如果哪天有人把 `node/` 也扫进来，这条会红，提醒他那不是收紧
     * 而是把一个合法的目录判成违规。
     */
    const files = browserHalfFiles(srcRoot);

    expect(files.some((one) => one.startsWith(nodeHalf))).toBe(false);
  });
});
