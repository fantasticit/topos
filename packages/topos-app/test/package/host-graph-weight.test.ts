import ts from 'typescript';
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
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * 这个模块静态 import 了哪些同包模块（`./x.js` 与 `@/x.js` 两种写法都算）。
 *
 * **纯类型导入不算边**：`import type … from` 在 `verbatimModuleSyntax: false` 下编译
 * 后完全消失，零运行时代价。把它算进来会让守卫红在一条并不存在的依赖上，而那时
 * "修法"是去改一个本来就没问题的导入——一条会教人做错事的规则比没有规则更糟。
 *
 * 混写的 `import { a, type B } from` **仍然算**：它有值导入，那条边是真的。
 */
function importsOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(srcRoot, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements.flatMap((node) => {
    if (
      (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) ||
      !node.moduleSpecifier ||
      !ts.isStringLiteral(node.moduleSpecifier)
    ) {
      return [];
    }
    if (ts.isExportDeclaration(node) && node.isTypeOnly) {
      return [];
    }
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) {
        return [];
      }
      if (
        !clause?.name &&
        clause?.namedBindings &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.every((one) => one.isTypeOnly)
      ) {
        return [];
      }
    }
    const spec = node.moduleSpecifier.text;
    const stem = (
      spec.startsWith('@/') ? spec.slice(2) : path.posix.join(path.posix.dirname(file), spec)
    ).replace(/\.js$/, '');
    return ['.ts', '.tsx']
      .map((ext) => stem + ext)
      .filter((one) => existsSync(path.join(srcRoot, one)));
  });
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
const HEAVY = [
  'shared/ui/MarkdownBody.tsx',
  'features/conversation/ui/transcript/ProcessCard.tsx',
  'features/conversation/ui/activity/TeamBoard.tsx',
  'features/conversation/ui/transcript/AppTranscript.tsx',
];

describe('连宿主那张模块图', () => {
  it('`use-host` 静态图里没有 Markdown / 图表渲染器', () => {
    const reachable = reachableFrom('app/bootstrap/use-host.ts');

    expect(HEAVY.filter((one) => reachable.has(one))).toEqual([]);
  });

  it('三个纯数据模块也一样——黑板的形状不该把画它的组件带进来', () => {
    const offenders = [
      'app/composition/live-state.ts',
      'app/composition/host-commands.ts',
      'features/conversation/data/activity/board-parse.ts',
    ].flatMap((entry) => {
      const reachable = reachableFrom(entry);
      const hits = HEAVY.filter((one) => reachable.has(one));
      return hits.length === 0 ? [] : [`${entry}: ${hits.join(', ')}`];
    });

    expect(offenders).toEqual([]);
  });

  it('这张图确实认得出重量级模块——判据本身得有区分力', () => {
    // `AppTranscript` 是真正要画正文的那个，它当然连得到 `MarkdownBody`。
    // 这一条在这里，是为了证明上面两条不是因为图算错了才空的。
    expect(
      reachableFrom('features/conversation/ui/transcript/AppTranscript.tsx').has(
        'shared/ui/MarkdownBody.tsx',
      ),
    ).toBe(true);
  });

  it('纯类型导入不算边，混写的算——两者的运行时代价不一样', () => {
    // `AppTranscript` 值导入了 `TeamBoard`（黑板是转录里的一张卡）：那条边是真的。
    expect(importsOf('features/conversation/ui/transcript/AppTranscript.tsx')).toContain(
      'features/conversation/ui/activity/TeamBoard.tsx',
    );
    // `use-team-board` 只要转录的类型，编译后那行不存在。
    expect(importsOf('features/conversation/application/activity/use-team-board.ts')).not.toContain(
      'features/conversation/model/transcript/transcript-types.ts',
    );
    // 而 `host-parse` 是 `import { emptyBoard, type TeamBoardData }`——有值，算。
    expect(importsOf('features/conversation/data/activity/board-parse.ts')).toContain(
      'features/conversation/model/activity/team-board-data.ts',
    );
  });
});
