/**
 * **侧栏分隔线不许画进标题栏那一段。**
 *
 * 用户原话：「侧边栏收起时，它的右边框从窗口最顶上一路画下来，横穿红绿灯按钮。」
 *
 * 实测（Chrome 1280×800，把根节点的 `--titlebar-inset` 置成桌面端那一档的 28px
 * ——`window-chrome.ts` 的 `TRAFFIC_LIGHT_INSET_PX`）改之前：
 *
 *   - 收起态侧栏 x ∈ [0, 64]，`border-right` 占 x ∈ [63, 64]，自 y=0 画到底
 *   - 展开态侧栏 x ∈ [0, 236]，`border-right` 占 x ∈ [235, 236]，同样自 y=0 画到底
 *
 * macOS 标准窗口的三颗灯圆心在 x = 20 / 40 / 60、半径 6，绿灯因此占 x ∈ [54, 66]、
 * y ∈ [8, 20]——**与收起态那条边框必然相交**；展开态那条远在红绿灯右边，所以这个
 * 缺陷只在收起时看得见。
 *
 * 改之后同一套探针（沿 x=63 那一列逐行取色，与左邻 x=58 对照）：线出现的第一行是
 * y=28，y ∈ [0, 27] 与左邻同色。`--titlebar-inset` 为 0 时（浏览器 / Windows / Linux）
 * 第一行回到 y=0，满高——那几处的窗口控件不在这个位置，没有要让的东西。
 *
 * **它守得住什么**：这条线从哪儿起画只有一处判据，且那一处引用的是
 * `--titlebar-inset` 而不是某个抄来的常数；以及旧的 `border-right` 没有被谁加回来
 *（`border` 画不了一段，加回来等于缺陷复现）。
 *
 * **它守不住什么**：这是样式表里的取值，不是渲染结果。线在屏幕上到底避开没避开，
 * 由上面那组实测像素说——与 `test/css-cascade.ts` 开头那条坦白同一档。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, type CssDeclaration } from '../../css-cascade.js';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/shared/ui/layout.module.css',
  ),
  'utf8',
);

/** CSS 模块的 `:global(...)` 只是个作用域标记，对选择器的形状不贡献任何东西。 */
const PARSED = parseCss(SHEET.replace(/:global\(([^)]*)\)/gu, '$1'));

const SIDER = '.ant-layout-sider';

function onSider(predicate: (one: CssDeclaration) => boolean): readonly CssDeclaration[] {
  return PARSED.declarations.filter((one) => one.selector.includes(SIDER) && predicate(one));
}

describe('侧栏与读区之间那条分隔线', () => {
  /**
   * **线由伪元素画，不由 `border` 画。**
   *
   * `border` 要么整条边都在、要么整条边都不在，没有「从 y=28 开始」这种形态——
   * 缺陷的根因就是这个。任何一条 `border-right` 重新出现在侧栏上都是复现。
   *
   * 变异：把 `border-right: 1px solid hsl(var(--border))` 加回
   * `.root .ant-layout-sider`，这一条红。
   */
  it('侧栏自己不画右边框', () => {
    const borders = onSider(
      (one) => one.property === 'border-right' || one.property === 'border-right-width',
    );

    expect(borders.map((one) => `${one.selector} { ${one.property} }`)).toHaveLength(0);
  });

  /**
   * **起点必须引用标题栏安全区那个变量。**
   *
   * 抄一个 `28px` 过来是等价的写法但不是等价的东西：那个值由
   * `window-chrome.ts` 按平台决定，浏览器 / Windows / Linux 上是 0。写死常数会让
   * 那三处凭空少掉一截线，而没有任何一处说得出为什么。
   *
   * 变异：把 `top: var(--titlebar-inset, 0px)` 改成 `top: 28px`，这一条红。
   */
  it('线从标题栏安全区的下沿起画', () => {
    const top = onSider((one) => one.selector.endsWith('::after') && one.property === 'top');

    expect(top).toHaveLength(1);
    expect(top[0]?.value).toContain('var(--titlebar-inset');
  });

  /**
   * **收起与展开共用同一条规则。**
   *
   * 两态只差侧栏宽度，线贴的都是同一条右边缘。给收起态单开一条，日后改线宽 / 线色
   * 只会有人想起其中一条，而漂移的形态是「展开时一条淡线、收起时一条深线」
   *（`rules/ux-design-principles.md` §2.1：状态判据只能有一处）。
   *
   * 变异：给 `.root .ant-layout-sider[data-collapsed='true']::after` 另写一条 `top`，
   * 上面那条「只有一条」立刻红；在这里也能看见分隔线的声明散到了两个选择器上。
   */
  it('分隔线只有一处声明，不按收起态分叉', () => {
    const selectors = new Set(
      onSider((one) => one.selector.endsWith('::after')).map((one) => one.selector),
    );

    expect([...selectors]).toStrictEqual(['.root .ant-layout-sider::after']);
  });
});
