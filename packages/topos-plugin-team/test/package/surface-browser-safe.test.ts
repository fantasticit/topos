import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * **这一屏跑在 webview 里，浏览器包里不能混进 Node。**
 *
 * 这条守的是一类**用例永远抓不到**的缺陷：`vitest` 跑在 Node 里，`node:path` 本来就在，
 * 所以引错了照样全绿；只有真浏览器会在运行期炸成
 * `Module "node:path" has been externalized for browser compatibility`。
 * 本轮真炸过一次——创建 Agent 那张运行时表改成从配置里取之后，界面侧多了一处
 * **取值**（而非取类型）的 `LOCAL_AGENT_PROVIDERS`，那个模块顶上一句
 * `import { isSafePathSegment } from '@topos/core'` 于是把 `scope/paths.ts` 连同
 * `node:path` 一起拽进了包。
 *
 * ## 判据为什么是这两条
 *
 * 1. **`node:` 内建**：直接引就是错，不必再论证。
 * 2. **顶层 `@topos/core` 的取值引用**：那个入口导出 `scope/index.js`，而 `scope/paths.ts`
 *    第一行就是 `node:path`。**取类型不算**——类型在编译期就擦掉了，一个字节都不进包，
 *    今天界面侧到处都在 `import type ... from '../agent-profile.js'`，把它们一并判违规
 *    会让这条守卫第一天就得被关掉。
 *
 * 追的是**包内相对引用**这张图：跨包那一跳由第 2 条判据直接拦住，不必去解析别人的产物。
 */
const NODE_BUILTIN = /^node:/u;
const CORE_TOP_LEVEL = '@topos/core';

interface Edge {
  readonly specifier: string;
  readonly typeOnly: boolean;
}

/** 取出一份源码里的全部 import / export-from，并记下它是不是纯类型的那一种。 */
function edgesOf(source: string): readonly Edge[] {
  const pattern = /(?:^|\n)\s*(?:import|export)(\s+type)?\s[^;]*?from\s+'([^']+)'/gu;
  const found: Edge[] = [];
  for (const match of source.matchAll(pattern)) {
    const specifier = match[2];
    if (specifier !== undefined) {
      found.push({ specifier, typeOnly: match[1] !== undefined });
    }
  }
  return found;
}

function resolve(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  const guess = path.resolve(path.dirname(fromFile), specifier.replace(/\.js$/u, ''));
  for (const candidate of [`${guess}.ts`, `${guess}.tsx`, path.join(guess, 'index.ts')]) {
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      /* 试下一个后缀。 */
    }
  }
  return undefined;
}

/** 从 `src/surface` 那棵子树出发，把包内相对引用一路走到底。 */
function violations(): readonly string[] {
  const entries = [
    path.join(SRC, 'surface', 'entry.tsx'),
    path.join(SRC, 'surface', 'standalone.tsx'),
  ];
  const queue = entries.filter((file) => {
    try {
      readFileSync(file, 'utf8');
      return true;
    } catch {
      return false;
    }
  });
  expect(queue.length, '一个入口都找不到，这条守卫等于没跑').toBeGreaterThan(0);

  const seen = new Set<string>(queue);
  const bad: string[] = [];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    const rel = path.relative(SRC, file);
    for (const edge of edgesOf(readFileSync(file, 'utf8'))) {
      if (edge.typeOnly) {
        continue;
      }
      if (NODE_BUILTIN.test(edge.specifier)) {
        bad.push(`${rel} → ${edge.specifier}`);
        continue;
      }
      if (edge.specifier === CORE_TOP_LEVEL) {
        bad.push(`${rel} → ${edge.specifier}（那个入口带着 scope/paths.ts 的 node:path）`);
        continue;
      }
      const next = resolve(file, edge.specifier);
      if (next !== undefined && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return bad;
}

describe('界面子树的浏览器安全', () => {
  it('从 surface 出发走不到任何 Node 内建，也不取值引用 @topos/core 顶层', () => {
    expect(violations()).toEqual([]);
  });
});
