/**
 * **这一屏四周那一圈留白由宿主出，页面一笔都不加。**
 *
 * 用户原话：「智能体页和知识库页的上下左右间距和我的文件页不一致。」
 *
 * 这一屏从前声明了"贴边"：宿主不出左右页边距，页面自己出，取的是另立的一格
 * `--space-pane-inline`（20px）。那一格的理由不算错——这一屏是张自带分栏的工作台，
 * 外面再套一圈"框里又一个框"。**可它一立，屏幕上就有了两档页边距**，而用户在
 * 「我的文件」与这一屏之间来回，读到的是两条对不上的左边界。
 *
 * 裁决（用户）：**三页统一吃 `--space-page-inline`，知识库放弃贴边**，
 * 代价是分栏表变窄、那几条分隔线不再拉到窗口两侧。于是这一屏退回最普通的一档：
 * 页边距出在宿主那层正文容器上（`@topos/app` 的 `layout.module.css`），
 * **这个包一笔都不出**。
 *
 * 只扫这个包自己的目录：跨包读别人的目录常量违反包边界（CLAUDE.md）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { WIKI_SURFACE } from '@/browser.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

const SHEET = 'surface/ui/wiki-pane.module.css';

function sheet(file: string): string {
  return readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
}

/**
 * 一条规则的左右内边距，写了几种形态就认几种。
 *
 * 简写按 CSS 自己的规则拆：一个值四边同取、两个或三个值取第二段、四个值取右与左。
 * 只认 `padding-inline` 的守卫会被一句 `padding: 0 20px 16px` 从底下绕过去——
 * 那正是这一屏从前的写法。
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

/** 选择器里出现过这个类的每一条规则，**连同媒体查询里的覆盖**。 */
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
  const source = readFileSync(path.join(SRC, 'surface/ui/WikiPane.tsx'), 'utf8');
  const found = /className=\{styles\.(\w+)\}\s+data-view=/u.exec(source)?.[1];
  if (found === undefined) {
    throw new Error('没找到带 data-view 的根元素：这一屏的根容器换了写法，守卫要跟着改');
  }
  return found;
}

describe('这一屏四周那一圈留白', () => {
  /**
   * **不许再声明"我自己出页边距"。**
   *
   * 这一格从前是 `flush: true`。它是整件事的入口：宿主一让位，这一屏就得自己
   * 决定出多少，而"多少"立刻长出第二个答案。
   *
   * 变异：给 `WIKI_SURFACE` 加回 `flush: true`，这一条红。
   */
  it('这一屏吃宿主那一档，不自带布局开关', () => {
    expect(Object.keys(WIKI_SURFACE).filter((key) => key === 'flush' || key === 'layout')).toEqual(
      [],
    );
  });

  /**
   * **横贯整屏的那几条带，左右一笔都不许自己加。**
   *
   * 根容器与它下面那两条横贯带（工具行、分栏表）是这一屏唯一够得着窗口两侧的东西；
   * 它们任何一条自己写一段左右内边距，屏幕上就是"宿主那一圈之外又一圈"。
   * 栏内的内边距（左栏、阅读区、工具行里那一行）不在此列——那是栏与它内容之间的事。
   *
   * 变异：把工具行改回 `padding: 0 20px 16px`，这一条红。
   */
  it('根容器与那两条横贯带不自己出左右内边距', () => {
    const text = sheet(SHEET);
    const bands = [rootClassName(), 'toolbar', 'layout'];
    const offenders = bands.flatMap((band) => {
      const blocks = rulesFor(text, band);
      if (blocks.length === 0) {
        throw new Error(`没扫到 .${band} 这一条，守卫盯着的类已经不存在了`);
      }
      return blocks
        .flatMap((block) => inlinePaddings(block))
        .filter((value) => value !== '0')
        .map((value) => `${band}=${value}`);
    });

    expect(offenders).toEqual([]);
  });

  /**
   * **页边距那一族的名字，这个包一个都不碰。**
   *
   * 不只是 padding：那一档从前还算进了分栏表的左栏宽度
   *（`calc(216px + var(--space-pane-inline) + 16px)`）。只盯 padding 的守卫会让
   * 栏宽留在那儿继续算一个已经没人出的数——屏幕上是左栏无端宽出一截。
   *
   * 变异：把左栏宽写回 `calc(216px + var(--space-page-inline) + 16px)`，这一条红。
   */
  it('这个包不引用任何页边距 token', () => {
    const names = new Set<string>();
    for (const file of [SHEET, 'surface/ui/wiki-media.module.css']) {
      for (const match of sheet(file).matchAll(/--space-[a-z-]*-inline(?![\w-])/gu)) {
        names.add(match[0]);
      }
    }

    expect([...names]).toEqual([]);
  });
});
