/**
 * **`./browser` 入口必须是浏览器安全的**（硬切 C6-1：成员帧契约迁出 core 后由它交给界面）。
 *
 * 与 `./cursor`、`./member-ref` 同一条理由：界面由 Vite 打包，`node:` 内置会被 externalize，
 * 编译通过、运行时才炸。判据是按 import 说明符逐个看——模块图闭包只许落在 core 的协议入口与
 * 插件契约包这两个浏览器安全的地方。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SPECIFIER = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;
const ALLOWED = new Set(['@topos/core/protocol', '@topos/plugin-contract']);

function specifiersOf(relative: string): readonly string[] {
  return [...readFileSync(path.join(packageRoot, 'src', relative), 'utf8').matchAll(SPECIFIER)].map(
    (match) => match[1] ?? '',
  );
}

/** 从入口出发沿相对 import 走完闭包，交出闭包里的全部包说明符。 */
function closureOf(entry: string): { readonly files: string[]; readonly packages: string[] } {
  const files: string[] = [];
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (files.includes(file)) {
      continue;
    }
    files.push(file);
    for (const specifier of specifiersOf(file)) {
      if (specifier.startsWith('.')) {
        queue.push(
          path.normalize(path.join(path.dirname(file), specifier.replace(/\.js$/u, '.ts'))),
        );
      } else {
        packages.add(specifier);
      }
    }
  }
  return { files, packages: [...packages] };
}

describe('`./browser` 窄入口', () => {
  it('闭包只落在 core 协议入口与插件契约包上', () => {
    const closure = closureOf('browser.ts');

    expect(closure.files).toContain(path.normalize('protocol/member-frames.ts'));
    expect(closure.packages.filter((name) => !ALLOWED.has(name))).toEqual([]);
  });
});
