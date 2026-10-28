/**
 * **用户设了桌面背景图时，正文可透壁纸；侧栏只在原生材质可用时透明。**
 *
 * 用户原话：「整块区域的背景被写死，背景图看不到了……侧栏那一侧是透得过去的。」
 *
 * 实测（Chrome 1440×900，`html[data-bg-image='on']`，隔离 Surface）从正文区往上
 * 逐层量 `background-color`：
 *
 *   - `.body`（滚动区）= `rgb(26, 26, 30)` —— 不透明
 *   - `.stage` / `.conversationColumn` / `.workArea` / `.main` / 两层 `.ant-layout` /
 *     `.root` / `#root` / `body` = **全是 `rgba(0, 0, 0, 0)`**
 *   - 壁纸画在 `html` 上
 *
 * 也就是说整条链上只有一层挡着。侧栏那一侧当时是 `rgba(241, 241, 243, 0.4)`（亮色档，
 * 透得过去）而暗色档是 `rgb(26, 26, 30)`（也挡着）——同一件事的两个形态。
 *
 * **判据落在层叠上，不落在"文件里写了什么"。** 壁纸规则、基础侧栏、原生材质
 * 三者的优先级必须按能力状态结算。所以这里用 `test/css-cascade.ts` 真算一遍层叠：
 * 层 → 特异度 → 源序。
 *
 * **它守不住什么**：这是层叠，不是渲染。透出来好不好看、字读不读得清，由实机截图说。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, winnerOf, type CssDeclaration } from '../../css-cascade.js';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/shared/ui/layout.module.css',
  ),
  'utf8',
);

/** CSS 模块的 `:global(...)` 只是个作用域标记，对层叠不贡献任何东西。 */
const PARSED = parseCss(SHEET.replace(/:global\(([^)]*)\)/gu, '$1'));

/** 选择器前缀里那些挂在根节点上的条件，在给定的根属性下成不成立。 */
function rootHolds(selector: string, attributes: Readonly<Record<string, string>>): boolean {
  const onRoot = /html((?:\[[^\]]+\])+)/u.exec(selector);
  if (onRoot === null) {
    return true;
  }
  return [...(onRoot[1] ?? '').matchAll(/\[([\w-]+)(?:='([^']*)')?\]/gu)].every((pair) => {
    const key = pair[1] ?? '';
    return pair[2] === undefined ? key in attributes : attributes[key] === pair[2];
  });
}

/** 在给定的根属性下，某个属性最终由哪一条规则给出。 */
function settles(
  target: string,
  property: string,
  attributes: Readonly<Record<string, string>>,
): CssDeclaration | undefined {
  const candidates = PARSED.declarations.filter(
    (one) =>
      one.property === property &&
      one.media.length === 0 &&
      one.selector.endsWith(target) &&
      rootHolds(one.selector, attributes),
  );
  return winnerOf(candidates, PARSED.layers);
}

const WITH_WALLPAPER = { 'data-bg-image': 'on' } as const;

describe('壁纸档下的窗口底', () => {
  /**
   * **滚动区自己不刷底。** 底色由它的祖先 `.main` 画一次——而 `.main` 已经带着壁纸
   * 那一档的让位规则。这一层再刷一遍，等于把"壁纸要不要透"这件事变成两处各答一次，
   * 而其中一处永远不会有人记得改。
   *
   * 变异：把 `background: hsl(var(--workspace-surface))` 加回 `.body`，这一条红。
   */
  it('滚动区那一层不声明底色', () => {
    const own = PARSED.declarations.filter(
      (one) => one.selector === '.body' && one.property === 'background',
    );

    expect(own).toHaveLength(0);
  });

  it('亮暗两档下，壁纸只让正文透出；没有原生材质时侧栏保持实色', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const attributes = { ...WITH_WALLPAPER, 'data-scheme': scheme };
      const main = settles('.main', 'background', attributes);
      const sider = settles('.ant-layout-sider', 'background', attributes);

      expect(main?.selector).toContain("[data-bg-image='on']");
      expect(sider?.selector).toBe('.root .ant-layout-sider');
      expect(sider?.value).toContain('--sidebar-surface');
    }
  });

  it('原生材质安装成功后，侧栏才使用玻璃背景', () => {
    const attributes = { ...WITH_WALLPAPER, 'data-translucency': 'native' };
    const sider = settles('.ant-layout-sider', 'background', attributes);

    expect(sider?.selector).toContain("[data-translucency='native']");
    expect(sider?.value).toContain('--glass-sidebar-fill-strength');
  });

  /**
   * 非壁纸状态仍读基础侧栏规则，不凭配色档做旁路覆盖。
   */
  it('没有壁纸时，侧栏的底仍由基础规则给出', () => {
    const sider = settles('.ant-layout-sider', 'background', { 'data-scheme': 'dark' });

    expect(sider?.selector).not.toContain("[data-bg-image='on']");
    expect(sider?.selector).toBe('.root .ant-layout-sider');
  });

  /**
   * **侧栏底色那个 token 必须挂在层叠里赢的那条规则上。**
   *
   * 这一条守的是一次真实的失败：`--sidebar-surface` 当初挂在
   * `.root .ant-layout-sider { background: hsl(var(--sidebar-surface)) }` 上，而同一份文件
   * 后面还有一条**选择器逐字相同**的 `.root .ant-layout-sider { background: … }`。两条同为
   * (0,2,0)，同权重后者胜——于是那个 token 连同「亮色档侧栏比正文暗一档」这条设计决定，
   * **一个像素都没上过屏**，而且没有任何一处会报错：token 定义在、规则在、grep 搜得到。
   *
   * 所以判据不能是「文件里写了这个 token」，必须是「**赢的那条引用了它**」——
   * 与这份文件其余几条一样，用 `css-cascade.ts` 真算一遍层叠。
   *
   * 变异：把赢的那条改回 `var(--material-background)`，这条立刻红。
   */
  it('没有壁纸时，侧栏的底来自 --sidebar-surface', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const sider = settles('.ant-layout-sider', 'background', { 'data-scheme': scheme });

      expect(sider?.value).toContain('--sidebar-surface');
    }
  });
});
