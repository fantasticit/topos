/**
 * **裸包名那一半要在 webview 里跑**（`topos-observability` design D5）。
 *
 * 那里没有 `spawn`、没有文件系统，探测不了任何东西。引进一个 `node:` 内置不会在
 * 本机报错——测试跑在 Node 里，什么都有——只会在桌面端加载那一刻整页白掉，
 * 而现象是"诊断页一片空白"，没有一处说得清为什么。
 *
 * 手法照抄 `@topos/core` 的 `test/protocol/no-node-dependency.test.ts`：ESLint 的
 * `no-restricted-imports` 管不到动态 `import()`、`require()` 与 `Buffer` 全局，
 * 静态扫描才兜得住。
 *
 * 比协议那条多守一样东西：**非相对导入必须是 `import type`**。裸包名这一半允许
 * 引 `@topos/core` 的类型（`SandboxEnforcement` 只该有一个定义处），但一旦有谁把它
 * 写成值导入，整个 core 运行时——连同它的 `node:fs`——就跟着进了 webview 的包。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcDir = path.join(packageRoot, 'src');
/** `src/node/` 是唯一豁免：真探测就住在那里，它本来就只给 cli / host 引。 */
const nodeDir = path.join(srcDir, 'node');

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return full === nodeDir ? [] : listSourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

const files = listSourceFiles(srcDir);
const sources = files.map(
  (file) => [path.relative(packageRoot, file), readFileSync(file, 'utf8')] as const,
);

/** 剥掉注释，避免"注释里提到 node:fs"被误判成依赖。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('裸包名那一半零 Node 依赖', () => {
  it('扫得到源文件——空集合会让下面那几条断言空转', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it('`src/node/` 确实被排除在射程之外，否则这份审计等于在自证', () => {
    expect(files.filter((file) => file.startsWith(`${nodeDir}${path.sep}`))).toEqual([]);
  });

  it.each(sources)('%s 不引入任何 node: 内置模块', (_file, source) => {
    const code = stripComments(source);

    expect(/from\s+['"]node:/.test(code)).toBe(false);
    expect(/import\s*\(\s*['"]node:/.test(code)).toBe(false);
    expect(/require\s*\(/.test(code)).toBe(false);
  });

  it.each(sources)('%s 不引入裸名 Node 内置模块', (_file, source) => {
    const code = stripComments(source);
    const bareBuiltins =
      /from\s+['"](fs|path|url|os|crypto|buffer|child_process|stream|util|http|https|net)(\/[^'"]*)?['"]/;

    expect(bareBuiltins.test(code)).toBe(false);
  });

  it.each(sources)('%s 不使用 Buffer / process 等 Node 全局', (_file, source) => {
    const code = stripComments(source);

    expect(/\bBuffer\b/.test(code)).toBe(false);
    expect(/\bprocess\s*\./.test(code)).toBe(false);
  });

  /**
   * **值导入只许是相对路径。** 一个 `import { X } from '@topos/core'` 写下去，
   * core 的运行时就被拖进了 webview 的产物；写成 `import type` 则在编译期整句消失。
   */
  it.each(sources)('%s 的非相对导入全是 import type', (_file, source) => {
    const code = stripComments(source);
    const external = [
      ...code.matchAll(/(^|\n)\s*import\s+(type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/g),
    ]
      .filter((match) => !(match[3] ?? '').startsWith('.'))
      .filter((match) => match[2] === undefined);

    expect(external.map((match) => match[3])).toEqual([]);
  });
});
