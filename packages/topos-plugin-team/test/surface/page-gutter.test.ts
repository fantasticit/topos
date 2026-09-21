/**
 * **这一屏四周那一圈留白，取宿主定的那个名字，不自己编一个。**
 *
 * 用户原话：「智能体页和知识库页的上下左右间距和我的文件页不一致。」
 *
 * 这一屏声明了 `layout: 'workbench'`：宿主那条工作栏与那层正文内边距整个不画，
 * 页边距**由页面自己出**。"自己出"说的是谁写那一行，不是"值也自己定"——
 * 出事的时候这里写的是 `padding: 24px 34px 0`，一个谁也没见过的 34px。
 *
 * ## 判名字，不判数字
 *
 * `--space-page-inline` 是 `clamp(28px, 4vw, 56px)`，屏幕多宽它就是多少；
 * 断某个像素数的用例第一次换视口就误红，而断"取的是同一个名字"要改就只能改
 * token 本身，那一改是全局的、看得见的。屏幕上三页真的对齐没有，由
 * `@topos/app` 的 `test/integration/tab-body-rhythm.browser.test.ts` 在真浏览器里量。
 *
 * 只扫这个包自己的目录：跨包读别人的目录常量违反包边界（CLAUDE.md）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

const TOKEN = 'var(--space-page-inline)';

function sheet(file: string): string {
  return readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
}

/**
 * 一条规则的左右内边距，写了几种形态就认几种。
 *
 * 简写按 CSS 自己的规则拆：一个值四边同取、两个或三个值取第二段、四个值取右与左。
 * 只认 `padding-inline` 的守卫会被一句 `padding: 24px 34px 0` 从底下绕过去——
 * 那正是这次出事的写法。
 */
function inlinePaddings(block: string): readonly string[] {
  const found: string[] = [];
  for (const match of block.matchAll(
    /(?:^|[;{\s])padding(-inline|-left|-right)?\s*:\s*([^;}]+)/gu,
  )) {
    const property = match[1] ?? '';
    const parts = (match[2] ?? '').trim().split(/\s+(?![^(]*\))/u);
    if (property === '-left' || property === '-right') {
      found.push(parts[0] ?? '');
    } else if (property === '-inline') {
      found.push(parts[0] ?? '', parts[1] ?? parts[0] ?? '');
    } else if (parts.length === 1) {
      found.push(parts[0] ?? '', parts[0] ?? '');
    } else if (parts.length === 4) {
      found.push(parts[1] ?? '', parts[3] ?? '');
    } else {
      found.push(parts[1] ?? '', parts[1] ?? '');
    }
  }
  return found;
}

/** 选择器里出现过这个类的每一条规则，**连同容器查询里的覆盖**。 */
function rulesFor(text: string, className: string): readonly string[] {
  const blocks: string[] = [];
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (new RegExp(`\\.${className}(?![\\w-])`, 'u').test(match[1] ?? '')) {
      blocks.push(match[2] ?? '');
    }
  }
  return blocks;
}

/**
 * 这一屏的根容器是哪个类，**从组件里取，不在守卫里抄一份**。
 *
 * 抄一份的下场是换了根节点之后守卫照样绿——它盯着的那个类已经没人用了。
 * 根节点认的是 `data-view`：这一屏的根元素自带这枚标记。
 */
function rootClassName(): string {
  const source = readFileSync(path.join(SRC, 'surface/CollaborationPane.tsx'), 'utf8');
  const found = /className=\{styles\.(\w+)\}\s+data-view=/u.exec(source)?.[1];
  if (found === undefined) {
    throw new Error('没找到带 data-view 的根元素：这一屏的根容器换了写法，守卫要跟着改');
  }
  return found;
}

describe('这一屏四周那一圈留白', () => {
  /**
   * **根容器的左右只许取那个 token。**
   *
   * 变异：把它改回 `padding: 24px 34px 0`，这一条红。
   */
  it('根容器的左右内边距取宿主那个 token', () => {
    const values = rulesFor(sheet('surface/collaboration-pane.module.css'), rootClassName());

    expect(values.length, '一条都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    const inline = values.flatMap((block) => inlinePaddings(block));
    expect(inline.length, '根容器一条左右内边距都没写，页边距不知道谁出').toBeGreaterThan(0);
    expect(inline.filter((value) => value !== TOKEN)).toEqual([]);
  });

  /**
   * **窄屏那一档也不许另写一个数。**
   *
   * 这里从前挂着一条 `@container collaboration (max-width: 640px) { padding-inline: 16px }`：
   * 它治的是"窄了要收一档"，可那件事 `--space-page-inline` 自己已经治了
   *（`clamp()` 的下界加上 `tokens.css` 里窄屏那一档）。两处各判一次，边界上必然分岔——
   * 而分岔的那一侧屏幕上没有任何东西说得出为什么。
   *
   * 上面那一条已经覆盖了容器查询里的覆盖（`rulesFor` 连 `@container` 一起扫），
   * 这一条只把话说明白：**根容器身上一个像素字面量都不许有。**
   *
   * 变异：在容器查询里加回 `padding-inline: 16px`，这一条红。
   */
  it('根容器身上没有像素字面量的左右内边距', () => {
    const inline = rulesFor(sheet('surface/collaboration-pane.module.css'), rootClassName())
      .flatMap((block) => inlinePaddings(block))
      .filter((value) => /\d/u.test(value) && !value.startsWith('var('));

    expect(inline).toEqual([]);
  });

  /**
   * **这个包不许再引用第二个页边距 token。**
   *
   * 出事的另一半是并存的第二格（`--space-pane-inline`，20px）：它当初是为"自带分栏的
   * 工作台"立的，理由写得也不算错——可它一立，屏幕上就有了两档页边距，
   * 而用户在两页之间来回。
   *
   * 变异：把根容器的左右改成 `var(--space-pane-inline)`，这一条红。
   */
  it('这个包只认那一个页边距 token', () => {
    const names = new Set<string>();
    for (const file of [
      'surface/collaboration-pane.module.css',
      'surface/avatar-field.module.css',
    ]) {
      for (const match of sheet(file).matchAll(/--space-[a-z-]*-inline(?![\w-])/gu)) {
        names.add(match[0]);
      }
    }

    expect(names.size, '一处都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect([...names]).toEqual(['--space-page-inline']);
  });
});
