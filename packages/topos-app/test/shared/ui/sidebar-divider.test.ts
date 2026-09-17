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

/*
 * 侧栏那一层在样式表里有两个名字：antd 的 `.ant-layout-sider`（基础规则挂在它上面），
 * 与本仓自己的 `.responsiveSider`（收起态那条挂在它上面，因为它还要带 `data-collapsed`）。
 * **两个都要认**，只认一个的后果是另一条规则整个逃出这份审计。
 */
const SIDERS = ['.ant-layout-sider', '.responsiveSider'];

function onSider(predicate: (one: CssDeclaration) => boolean): readonly CssDeclaration[] {
  return PARSED.declarations.filter(
    (one) => SIDERS.some((name) => one.selector.includes(name)) && predicate(one),
  );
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
   * **让开窗口控件那一行的，只有收起态；展开态到顶。**
   *
   * 让开的理由是几何的，而几何**只在收起态成立**：收起态侧栏右沿在 x≈64，而 macOS 的
   * 绿灯占 x ∈ [54, 66]，两者必然相交；展开态右沿在 x≈236，离红绿灯一百多像素。
   * 两态共用一个起点的代价是展开时白白在顶上缺 28px——用户报的正是这个。
   *
   * 收起那一条**必须引用那个变量**，抄一个 `28px` 过来是等价的写法但不是等价的东西：
   * 它由 `window-chrome.ts` 按平台决定，浏览器 / Windows / Linux 上是 0，写死常数会让
   * 那三处凭空少掉一截线，而没有任何一处说得出为什么。
   *
   * 实测（把 `--titlebar-inset` 置成桌面端那一档的 28px）：展开 `top: 0px`、右沿 236；
   * 收起 `top: 28px`、右沿 64。
   */
  it('展开态从顶上起画，收起态让开标题栏安全区', () => {
    const tops = onSider((one) => one.selector.endsWith('::after') && one.property === 'top');
    const collapsed = tops.filter((one) => one.selector.includes('data-collapsed'));
    const expanded = tops.filter((one) => !one.selector.includes('data-collapsed'));

    /* **两态各只许有一条**：`Object.fromEntries` 那种写法会让重复的键静默取最后一条，
       于是「同一态被声明了两次」这件事悄悄溜过去。 */
    expect([expanded.length, collapsed.length]).toStrictEqual([1, 1]);
    expect(expanded[0]?.value.trim()).toBe('0');
    expect(collapsed[0]?.value).toContain('var(--titlebar-inset');
    /*
     * **属性的取值也要钉住，不能只钉属性名。** CSS 这边写 `[data-collapsed='yes']`、
     * 而 `AppShell` 那边渲染出 `"true"`，收起态规则就整个不匹配、红绿灯下那条线原样
     * 回来——实测那种状态下这三条与渲染那条**全部绿**。判据横跨样式表与组件两层，
     * 两层各钉自己那一半时，接缝上是没人守的。
     */
    expect(collapsed[0]?.selector).toContain("[data-collapsed='true']");
  });

  /**
   * **线本身只许在基础规则上声明；`top` 是唯一允许分叉的属性。**
   *
   * 这一条此前写的是「`::after` 只许有一条规则」，理由是防线宽 / 线色漂移——日后改一处
   * 只会有人想起其中一条，屏幕上就成了「这一态一条淡线、那一态一条深线」
   *（`rules/ux-design-principles.md` §2.1：状态判据只能有一处）。
   *
   * 那条约束管得太宽，它顺带禁掉了「让开红绿灯只在收起态成立」这件必须做的事。
   * **但第一次放宽放过头了**：改成「收起那条只许声明 `top`」之后，只有收起/展开这一根轴
   * 还设防，别的轴整个漏掉——实测加一条
   * `html[data-scheme='dark'] .root .ant-layout-sider::after { background: … }`，那一版
   * 三条全绿放行，而旧版双红。**而这份文件的病史里，被暗色档规则同权重顶掉的侧栏声明
   * 已经发生过两次**（`--material-lensing` 那条投影、壁纸那一档的底色），不是假想威胁。
   *
   * 所以判据换成按**属性**切，不按选择器切：除 `top` 之外的任何声明，都必须落在唯一那条
   * 基础规则上。覆盖面回到旧版，而豁口正好只开在需要的那一处。
   *
   * 变异：给收起那条加一行 `background` / `width`，或给任何一档另写一条带 `background`
   * 的 `::after`，这一条立刻红。
   */
  it('画线的规则块总共只有两个，线本身只在基础那一块里', () => {
    /*
     * **数规则块，不数选择器字符串。**
     *
     * 这一条此前写成对 `selector` 去重后比对。那样写**逐字相同的第二条规则整个隐形**
     * ——而这份文件出过的事故正是这个形态（`workspace-backdrop.test.ts` 里记着：
     * 同一份文件后面还有一条选择器逐字相同的 `.root .ant-layout-sider { background }`，
     * 同权重后者胜，前一条一个像素没上过屏）。实测漏掉的形态有四种：同选择器第二块、
     * 包在 `@media` 里的、包在 `@layer` 里的、以及并进选择器组的。
     *
     * 改成从源文本数**块**：画这条线的 `::after` 规则块必须正好两个——基础那一块与
     * 收起那一块，多一块就是分叉。
     */
    /*
     * **先把 `:global(...)` 的壳整份剥掉，再数块。**
     *
     * 从前是数完块、再对捕获到的选择器剥壳。那样写漏掉的是伪元素**写在括号内侧**
     * 的拼法：`.root :global(.ant-layout-sider::after) { … }` 与本文件现用的
     * `.root :global(.ant-layout-sider)::after { … }` 产出的 CSS 完全等价，但
     * `::after` 与 `{` 之间多了一个 `)`，上面那条正则匹配不上，整块从计数里消失。
     * 而剥壳后它与基础规则逐字相同，「线只在基础那一块」那半也照样通过——于是
     * **最容易出现的那种同选择器重复，这条用例整个是瞎的**（实测：追加一块
     * `.root :global(.ant-layout-sider::after) { background; width }`，3/3 全绿）。
     */
    const unwrapped = SHEET.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/:global\(([^)]*)\)/gu, '$1');
    const blocks = [...unwrapped.matchAll(/([^{}]*::after)\s*\{/gu)]
      .map((one) => (one[1] ?? '').trim())
      .filter((one) => SIDERS.some((name) => one.includes(name)));

    expect(blocks).toStrictEqual([
      '.root .ant-layout-sider::after',
      ".root .responsiveSider[data-collapsed='true']::after",
    ]);

    /* 线本身那几条声明仍然只许落在基础那一块上。 */
    const notTop = onSider((one) => one.selector.endsWith('::after') && one.property !== 'top');

    expect(notTop.every((one) => one.selector === '.root .ant-layout-sider::after')).toBe(true);
  });
});
