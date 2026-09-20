/**
 * **独立页面的标题带只有两段：上内边距 + 标题本身。**
 *
 * 用户原话：「知识库那一屏标题上下留白太多，参考「智能体」的标题设计。」
 *
 * 实测（Chrome 1440×900、亮色、知识库）改之前：标题下沿 54、这一屏第一个控件上沿 87
 * ——中间 33px 是三段互不相干的留白叠出来的：
 *
 *   1. `.content` 的 `min-height: 42px` 比标题本身（`--fs-2xl` × 1.25 = 28px）高出 7px
 *   2. `.bar` 的 6px 下内边距
 *   3. `layout.module.css` 里 `.body` 的 20px 上内边距
 *
 * 参照物当时是「智能体」：它声明 `layout: 'workbench'`，宿主这条栏整个不画，它自己那条
 * `.topbar` 一共 52px、内容紧跟其后，中间没有第二段留白。（那一页现在也走这条栏了，
 * 见 `topos-agent-modal-builders`；参照关系因此反过来了，而这三条约束一字未变。）
 * 这里照同一条办：前两段归零，
 * **标题与内容之间只剩 `.body` 那一段**——判据只有一处。
 * 改之后实测：标题带 54px（原 67）、首个控件上沿 74（原 87）、净空 20（原 33）。
 *
 * **它守不住什么**：这是样式表里的取值，不是渲染结果。三段加起来在屏幕上好不好看，
 * 由实机截图说（同一条坦白 `test/css-cascade.ts` 也写过）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

function sheetOf(file: string): string {
  return readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/', file),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//gu, '');
}

const WORKBAR = sheetOf('app/shell/app-workbar.module.css');
const TOKENS = sheetOf('shared/theme/tokens.css');

function declaration(sheet: string, selector: string, property: string): string | undefined {
  return new RegExp(`${selector}\\s*\\{[^}]*?\\b${property}:\\s*([^;}]+)`, 'u')
    .exec(sheet)?.[1]
    ?.trim();
}

const PANE_BAR = "\\.bar\\[data-workbar-layout='pane'\\]";
const PANE_CONTENT = "\\.content\\[data-workbar-content-layout='pane'\\]";

describe('独立页面的标题带', () => {
  /**
   * **下内边距必须是 0。** 留着它，标题与内容之间就有两段间距各说一次，而调整时
   * 只会有人想起其中一段。
   *
   * 变异：把它改回 `6px`，这一条红。
   */
  it('标题带不在下沿另留一段间距', () => {
    const padding = declaration(WORKBAR, PANE_BAR, 'padding-block');

    expect(padding).toBeDefined();
    expect(padding?.split(/\s+/u).at(-1)).toBe('0');
  });

  /**
   * **槽高不许高出标题。** 42px 是对话那一档的槽高——那一档要摆得下三个槽
   *（缩略标题、线程名、未连接状态条）；套到只装一行标题的这一档上，标题上下会各多出
   * 7px 谁也没设计过的空当。
   *
   * 变异：把它改回 `42px`，这一条红。
   */
  it('标题这一行的高度由标题自己给', () => {
    expect(declaration(WORKBAR, PANE_CONTENT, 'min-height')).toBe('0');
    // 对话那一档不受影响：它的槽高留在基础规则里。
    expect(declaration(WORKBAR, '\\.content', 'min-height')).toBe('42px');
  });

  /**
   * **上内边距那一段收不得**，它钉的是三件事：
   *
   *   - 侧栏品牌那一行的上边界（实测折栏按钮上沿在 26，页面标题与它共用同一条线；
   *     先试过收到 14px，标题比侧栏那一行高出 10px，一屏之内两条本该对齐的上边界错开）
   *   - macOS 壳里红绿灯的安全区（`--titlebar-inset`，只有真在壳里才不是 0）
   *   - `layout: 'workbench'` 那一档（智能体页）——它从前自己画标题并另读一遍这一格，
   *     现在标题归了这条栏（`topos-agent-modal-builders`），因此这一格只剩这一个消费点
   *
   * 因此这里**取的是 token 的名字**，数写在 `tokens.css` 的
   * `--space-page-title-block` 那一格里；两处各写一份 `calc(26px + …)` 就是把同一件
   * 事说两遍，而说两遍的下场这一支已经见过好几回了。
   *
   * 变异：把 `padding-block` 改回 `calc(26px + var(--titlebar-inset, 0px)) 0`，这一条红。
   */
  it('上内边距取标题带那一格，而那一格给品牌行对齐与标题栏安全区都留了位', () => {
    const padding = declaration(WORKBAR, PANE_BAR, 'padding-block');

    expect(padding?.split(/\s+/u)[0]).toBe('var(--space-page-title-block)');
    const band = /--space-page-title-block:\s*([^;}]+)/u.exec(TOKENS)?.[1];
    expect(band).toContain('26px');
    expect(band).toContain('var(--titlebar-inset');
  });
});
