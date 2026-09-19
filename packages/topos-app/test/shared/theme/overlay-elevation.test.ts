/**
 * **浮层的投影与描边按「层级」归档，不按组件归档。**
 *
 * 用户原话：「不同弹窗/浮层用的投影与描边对不齐——有的有边没影、有的影子浓度不同、
 * 有的在壁纸档下边缘糊掉。」
 *
 * 实测下来，屏幕上真正对不齐的是这三件事（都用 `getComputedStyle` 量过，不是读源码猜的）：
 *
 *  1. **提示条（`message`）有一档最重的投影，却一条边都没有**：实测
 *     `border-top-width: 0px`，而同一档的下拉、气泡、命令面板都带 1px 边。壁纸档下
 *     它压在一张花图上，投影糊进背景，边界只剩"字的轮廓"。
 *  2. **三枚"抬起的控件"（两枚活跃徽章 + 回到最新）声明了投影，但一条都没上过屏。**
 *     它们是 antd 的 `Button`，而 antd 6 把 `box-shadow: var(--ant-btn-shadow)` 写在
 *     `.ant-btn.ant-btn-variant-outlined`（0-2-0）上，运行时注入又总在静态样式表之后
 *     ——CSS Module 里的单类名（0-1-0）连平手都算不上。实测三枚的计算值都是
 *     `rgba(26, 26, 30, 0.02) 0px 0px 0px 0px`，也就是**没有投影**。
 *     （那格变量是 antd 的 `defaultShadow`，本仓把 `controlOutlineWidth` 设成 0，
 *     于是它塌成了 `0 0 0 0`。）
 *  3. **投影的墨色不许写成 `var(--foreground)`。** 前景色在暗色档是近白
 *     （`240 6% 96%`），于是那条投影在暗色档变成一圈**白光**。`--shadow-sm/md/lg`
 *     自己按档位重定义过墨色（暗档是纯黑），手写的那几条没有。实测侧栏右缘在暗色档
 *     是 `rgba(244, 244, 245, 0.42) 14px 0px 32px -24px`。
 *
 * **不在这份审计里的（是刻意的层级差，不是不一致）**：
 *
 *  - 提示条（`tooltip`）**反色**，整个交还给 antd 的主题——它靠反色把自己拔出来，
 *    不靠边与影（裁决写在 `ui-material.css` 那一段）。
 *  - 对话框遮罩 0.44 与抽屉遮罩 0.18 的差（打断主流程 vs 与主流程并行）。
 *  - 内容层卡片的 `--shadow-sm`：那是内容层，不归这套。
 *  - `0 0 0 Npx` 形态与 `inset` 形态：那是**描边环**与内描边，不是投影。
 *
 * **它守得住什么**：源码里写下的形态与层叠的胜负。**守不住什么**：渲染。
 * 三枚控件"到底看不看得见影子"由实机截图说（同一条坦白 `test/css-cascade.ts` 也写过）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, specificityOf, winnerOf, type CssDeclaration } from '../../css-cascade.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

/** `:global(...)` 只是个作用域标记，对层叠与选择器形状都不贡献什么。 */
function sheet(absolute: string): string {
  return readFileSync(absolute, 'utf8').replace(/:global\(([^)]*)\)/gu, '$1');
}

function cssFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return cssFilesUnder(full);
    }
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

/**
 * 一条 `box-shadow` 是不是**投射的影子**。
 *
 * 判据只有一条：非 `inset`，且有模糊半径。`0 0 0 1px` 那种是描边环——它画的是边界，
 * 墨色本来就该跟着前景走；`inset` 是内描边或被遮罩罩住的光束（团队看板那一处）。
 * 把这两类一起扫进来会得到一份全是误报的名单。
 */
function isCastShadow(value: string): boolean {
  if (value.includes('inset')) {
    return false;
  }
  /*
   * **先把函数整块抹掉再拆逗号**：`hsl(var(--foreground) / 0.1)` 自己不含逗号，但
   * `rgba(0, 0, 0, .4)` 含——不抹掉的话一层会被拆成四层，模糊半径整个错位。
   * 逐层往里剥，直到没有括号为止（`hsl(var(…))` 是两层）。
   */
  let flat = value;
  while (/\([^()]*\)/u.test(flat)) {
    flat = flat.replace(/[\w-]*\([^()]*\)/gu, 'C');
  }
  return flat.split(',').some((layer) => {
    const numbers = layer.match(/-?\d*\.?\d+/gu) ?? [];
    // 语法是 `<x> <y> <blur>? <spread>? <color>?`：第三个数就是模糊半径。
    return numbers.length >= 3 && Number(numbers[2]) !== 0;
  });
}

describe('浮层的投影与描边按层级归档', () => {
  /*
   * ── 一、提示条：有影就必须有边 ──────────────────────────────────────
   *
   * 断言的是"同一档的三样一起给"，不是某个具体色值——色值属于表现层。
   */
  it('提示条与浮层同档：边与影由这一档给，底不在这里写', () => {
    const declarations = parseCss(sheet(path.join(SRC, 'shared/theme/antd-message.css')))
      .declarations.filter((one) => one.selector.includes('ant-message-notice'))
      .map((one) => one.property);
    expect(declarations).toContain('box-shadow');
    // 这一条当初是红的那条：提示条此前只有底与影，一条边都没有。
    expect(declarations).toContain('border');
    /*
     * **底这一格从此归主题算法，不归这份样式表。**
     *
     * 提示条原先走 antd 的静态方法，那棵树在 `ConfigProvider` 之外，底色只能由 CSS
     * 补。现在它由挂在 `ConfigProvider` 之内的 `<App>` holder 渲染（`app-statics.tsx`），
     * `colorBgElevated` 本来就是 `surface.card`——在真浏览器里量过，把那一行去掉，
     * 亮暗两档的 `background-color` 逐位不变。再写回来就是把一格实色钉死在主题之外：
     * 用户换配色时它不跟着走，而没有任何一处说得出为什么。
     *
     * 「底到底对不对」由 `antd-static-theme.browser.test.ts` 量着，不由这里的形态守。
     */
    expect(declarations).not.toContain('background');
  });

  /*
   * ── 二、抬起的控件：投影必须赢过 antd ────────────────────────────────
   *
   * 这三处都是 antd 的 `Button`。把 antd 真正注入的那两条**照抄进来一起算层叠**
   * （源序在后，与运行时一致），看最后谁给出 `box-shadow`。照抄的出处：
   * `antd/es/button/style/variant.js` 第 36 行与第 91 行。
   */
  const RAISED = [
    { file: 'features/conversation/ui/activity/active-dock.module.css', klass: 'badge' },
    { file: 'features/conversation/ui/activity/team-activity.module.css', klass: 'badge' },
    { file: 'features/conversation/ui/transcript/scroll-to-latest.module.css', klass: 'jump' },
  ] as const;

  const ANTD_BUTTON = `
    .ant-btn { --ant-btn-shadow: none; }
    .ant-btn.ant-btn-color-default { --ant-btn-shadow: var(--ant-default-shadow); }
    .ant-btn.ant-btn-variant-outlined { box-shadow: var(--ant-btn-shadow); }
  `;

  for (const one of RAISED) {
    it(`${one.klass}（${path.basename(one.file)}）的投影压得过 antd 的按钮样式`, () => {
      const parsed = parseCss(`${sheet(path.join(SRC, one.file))}\n${ANTD_BUTTON}`);
      /*
       * 这枚控件同时挂着 `.<klass>`、`.ant-btn`、`.ant-btn-color-default`、
       * `.ant-btn-variant-outlined` 四个类（实测 classList），所以凡是只由这四个类
       * 组成的单段选择器都命中。
       */
      const worn = new Set([
        one.klass,
        'ant-btn',
        'ant-btn-color-default',
        'ant-btn-variant-outlined',
      ]);
      const matches = (selector: string): boolean => {
        const classes = selector.match(/\.[\w-]+/gu);
        return (
          classes !== null &&
          selector.replace(/\.[\w-]+/gu, '') === '' &&
          classes.every((piece) => worn.has(piece.slice(1)))
        );
      };
      const pick = (property: string): CssDeclaration | undefined =>
        winnerOf(
          parsed.declarations.filter(
            (decl) =>
              decl.property === property && decl.media.length === 0 && matches(decl.selector),
          ),
          parsed.layers,
        );

      /*
       * **往里解一层变量**：antd 自己写的是 `box-shadow: var(--ant-btn-shadow)`，
       * 真正的值在那格变量上——覆盖它才是 antd 的扩展点（改属性要抬到 0-3-0 才压得过，
       * 而且会把 hover / active 一起接管）。`css-cascade.ts` 明写了 `var()` 只解一层，
       * 这里正好一层。
       */
      const direct = pick('box-shadow') ?? pick('--ant-btn-shadow');
      const indirect = /^var\((--[\w-]+)\)$/u.exec(direct?.value ?? '')?.[1];
      const shadow = indirect === undefined ? direct : (pick(indirect) ?? direct);
      expect(shadow).toBeDefined();
      // 赢的那条必须是本仓写的（走 `--material-*` 那道阶梯），不是 antd 的缺省。
      expect(shadow?.value).toMatch(/--material-/u);
    });
  }

  /*
   * ── 三、投影的墨色不许跟着前景走 ─────────────────────────────────────
   *
   * 全仓扫一遍：`--shadow-*` 的定义本身住在 `tokens.css`，那份文件按亮暗两档各写一次
   * 墨色，是这条规矩的**出处**而不是违例，所以排除它。
   */
  /*
   * ── 四、气泡那张面：选择器得指着真节点，且压得过 antd ────────────────
   *
   * 这一条是上一轮那两桩"写着但从没上过屏"的第三桩。浮层档原先把气泡写成
   * `.ant-popover-inner`，而 **antd 6 的气泡里没有这个节点**——真正那张面叫
   * `.ant-popover-container`（`antd/es/popover/style/index.js` 第 60 行），`-inner`
   * 只出现在预设色那一支，本仓一处都没用。实测计算值：`border-top-width: 0px`、
   * `box-shadow: none`，一圈边一层影都没有。
   *
   * 两条判据分开写，因为它们坏的方式不一样：一条是**指错了节点**（怎么写都不生效），
   * 一条是**特异度不够**（今天恰好看不出来，明天 antd 给那张面加一条边就当场失效）。
   */
  it('气泡的表面不再指着 antd 6 里不存在的 .ant-popover-inner', () => {
    const offenders = cssFilesUnder(SRC)
      .flatMap((file) =>
        parseCss(sheet(file))
          .declarations.filter((decl) => decl.selector.includes('ant-popover-inner'))
          .map((decl) => `${path.relative(SRC, file)} ${decl.selector}`),
      )
      /* 同一条规则里的每个属性各算一次，名单上只要出处。 */
      .filter((one, at, all) => all.indexOf(one) === at);
    expect(offenders).toEqual([]);
  });

  it('气泡表面那条规则的特异度，严格高于 antd 自己那条', () => {
    /*
     * antd 注入时的形态：`:where(.css-hash)` 记 0，两个类名合计 (0,2,0)。
     * 抄自 `antd/es/popover/style/index.js`（`componentCls` + `-container`）。
     */
    const theirs = specificityOf(':where(.css-hash).ant-popover .ant-popover-container');
    const ours = parseCss(sheet(path.join(SRC, 'shared/theme/ui-material.css')))
      .declarations.filter(
        (decl) => decl.selector.includes('ant-popover-container') && decl.property === 'box-shadow',
      )
      .map((decl) => specificityOf(decl.selector));
    expect(ours.length).toBeGreaterThan(0);
    for (const mine of ours) {
      /*
       * 只比类名那一档就够：三条都没有 id，元素那一档都是 0。**平手不算赢**——
       * antd 的规则是运行时注入的，永远排在静态样式表后面，同权重下它胜。
       */
      expect(mine[1]).toBeGreaterThan(theirs[1]);
    }
  });

  it('模块样式表里的投射投影，墨色一律走阶梯 token，不写 var(--foreground)', () => {
    const offenders = cssFilesUnder(SRC)
      .filter((file) => !file.endsWith(path.join('shared', 'theme', 'tokens.css')))
      .flatMap((file) =>
        parseCss(sheet(file))
          .declarations.filter(
            (decl) =>
              decl.property === 'box-shadow' &&
              decl.value.includes('var(--foreground)') &&
              isCastShadow(decl.value),
          )
          .map((decl) => `${path.relative(SRC, file)} ${decl.selector}`),
      );
    expect(offenders).toEqual([]);
  });
});
