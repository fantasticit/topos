/**
 * **一张成员卡里有三档密度**（`design.md` D12）。
 *
 * 身份一行、动作一条导轨、结论满宽正文——差别不是"元素多少"，是权重分不分得开
 * （`rules/ux-design-principles.md` §1.1）。导轨里那些行是转录里**原样搬过来的**
 * （同一批组件、同一套画法），在那边它们是这一轮的主角，在这张卡上只是结论的凭据，
 * 因此整段降一档。
 *
 * ## 为什么是源码审计，不是渲染断言
 *
 * jsdom 不做布局也不解析 CSS 模块：字号在渲染出来的 DOM 上量不到。变异检验实测过
 * ——把那两行降档规则整块删掉，全套用例一条都不红。所以判据挪到**规则在不在**这一层
 * （与 `turn-state-style.test.ts` 同一口径），几何观感由实机截图说
 * （`assets/impl-team-member-merge-*.png`）。
 *
 * 断的是**结构，不是具体数值**：降到哪一档由样式表自己定，这里只要求"导轨确实压了
 * 字号档，而且压的是 token 不是某个像素值"。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SHEET = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../src/features/conversation/ui/activity/team-board.module.css',
);

/** 取一条规则的声明块。**去注释再取**——注释里写着规则本身，会把审计骗过去。 */
function blockOf(selector: string): string {
  const css = readFileSync(SHEET, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const at = css.indexOf(`${selector} {`);
  if (at < 0) {
    return '';
  }
  const from = css.indexOf('{', at);
  return css.slice(from + 1, css.indexOf('}', from));
}

describe('成员卡的三档密度', () => {
  /**
   * 导轨整段**降**一档：压的是字号 token，不是某个写死的像素。
   *
   * **方向也要断**：只断"有一条 `--fs-x: var(--fs-y)`"的话，把它改成升档
   * （`--fs-sm: var(--fs-base)`）照样绿（独立评审点名）。这里逐条钉住映射本身。
   */
  it('导轨把两档字号各降一级，方向不许反', () => {
    const trail = blockOf('.trail');

    expect(trail).toMatch(/--fs-base:\s*var\(--fs-sm\)/);
    expect(trail).toMatch(/--fs-sm:\s*var\(--fs-xs\)/);
  });

  /**
   * **结论比导轨重一档**：它是这张卡的产出，导轨只是凭据。两者之间还有一条上边界
   * ——否则结论读起来像导轨的最后一行。
   */
  it('结论比导轨重一档，并且有一条分界', () => {
    const verdict = blockOf('.trail + .content');

    expect(verdict).toMatch(/font-size:\s*var\(--fs-base\)/);
    expect(verdict).toMatch(/border-top:/);
  });

  /**
   * **抬头永不收缩**：卡片有高度上限之后 flex 会去找可以压扁的子项，而抬头是这张卡上
   * 最该一眼读到的东西（谁 / 跑在什么上 / 什么状态）。该让位的是导轨，它自己会滚。
   */
  it('抬头不收缩，导轨才是会滚的那一块', () => {
    expect(blockOf('.meta')).toMatch(/flex-shrink:\s*0/);
    expect(blockOf('.trail')).toMatch(/overflow-y:\s*auto/);
    expect(blockOf('.trail')).toMatch(/min-height:\s*0/);
  });

  /**
   * **名册是竖排的**（D11）：卡里进了执行流之后，240px 的并排列逐字符读不了命令与
   * 绝对路径，而这两样恰恰是这一层唯一不许用省略号的内容。
   */
  it('名册竖排，不是并排网格', () => {
    const roster = blockOf('.roster');

    expect(roster).toMatch(/flex-direction:\s*column/);
    expect(roster).not.toMatch(/grid-template-columns/);
  });
});
