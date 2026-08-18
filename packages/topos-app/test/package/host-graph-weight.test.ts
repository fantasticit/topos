/**
 * **连宿主那条路径上不许挂着渲染器。**
 *
 * `use-host` 是客户端起来之后第一件事。它的模块图曾经一路静态连到 `MarkdownBody`，
 * 再连到 Shiki 与 Mermaid——于是「连上 sidecar」这一步要先把两个语法/图表引擎初始化
 * 完，实测 `import('@/use-host.js')` 从 183ms 涨到约 1460ms。
 *
 * 那条边不是有人存心加的，是三个纯数据模块（`live-state` / `host-commands` /
 * `host-parse`）为了一个 `emptyBoard` 去 import 了画黑板的那个组件。一次拆文件、
 * 一次顺手的自动补全就能把它接回来，而接回来之后**没有任何地方会报错**：
 * 用例照样全绿，只是每次开机慢一秒多。
 *
 * 判据落在**静态图**而不是计时上：计时在不同机器上抖动能有两三倍，那种断言不是在
 * 守边界，是在制造 flaky。
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/** 这个模块静态 import 了哪些同包模块（`./x.js` 与 `@/x.js` 两种写法都算）。 */
function importsOf(file: string): readonly string[] {
  const text = readFileSync(path.join(srcRoot, file), 'utf8');
  const found: string[] = [];
  const pattern = /from\s+'((?:\.\/|@\/)[^']+)'/g;
  let match = pattern.exec(text);
  while (match !== null) {
    const spec = (match[1] ?? '').replace(/^@\//, '').replace(/^\.\//, '').replace(/\.js$/, '');
    for (const ext of ['.ts', '.tsx']) {
      if (existsSync(path.join(srcRoot, spec + ext))) {
        found.push(spec + ext);
      }
    }
    match = pattern.exec(text);
  }
  return found;
}

/** 从 `entry` 出发静态可达的全部同包模块。 */
function reachableFrom(entry: string): ReadonlySet<string> {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    for (const next of importsOf(queue.shift() as string)) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/*
 * 渲染器与拖着渲染器的那几个组件。**列的是模块不是包名**：`@streamdown/*` 只出现在
 * `MarkdownBody` 里，而把它拖进来的从来是中间那几层组件。
 */
const HEAVY = ['MarkdownBody.tsx', 'ProcessCard.tsx', 'TeamBoard.tsx', 'AppTranscript.tsx'];

describe('连宿主那张模块图', () => {
  it('`use-host` 静态图里没有 Markdown / 图表渲染器', () => {
    const reachable = reachableFrom('use-host.ts');

    expect(HEAVY.filter((one) => reachable.has(one))).toEqual([]);
  });

  it('三个纯数据模块也一样——黑板的形状不该把画它的组件带进来', () => {
    const offenders = ['live-state.ts', 'host-commands.ts', 'host-parse.ts'].flatMap((entry) => {
      const reachable = reachableFrom(entry);
      const hits = HEAVY.filter((one) => reachable.has(one));
      return hits.length === 0 ? [] : [`${entry}: ${hits.join(', ')}`];
    });

    expect(offenders).toEqual([]);
  });

  it('这张图确实认得出重量级模块——判据本身得有区分力', () => {
    // `AppTranscript` 是真正要画正文的那个，它当然连得到 `MarkdownBody`。
    // 这一条在这里，是为了证明上面两条不是因为图算错了才空的。
    expect(reachableFrom('AppTranscript.tsx').has('MarkdownBody.tsx')).toBe(true);
  });
});
