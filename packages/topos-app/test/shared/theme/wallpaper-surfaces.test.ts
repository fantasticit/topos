/**
 * **用户设了图片主题之后，内容层要让壁纸透出来；浮层不让。**
 *
 * 用户原话：「定时任务的我的任务卡片、agent 协作中心、我的文件的表格、专家与技能的
 * 卡片、插件页的卡片——背景写死了，壁纸透不出来」「我要透，再加一定透明度」。
 *
 * ## 为什么只有内容层该让
 *
 * `DESIGN.md` 把界面分成**内容层**（工作面：卡片、表格、面板）与 **UI 层**（浮层：
 * 模态、下拉、气泡、命令面板、输入坞）。内容层底下压着的是壁纸，让路才看得见它；
 * 浮层底下压着的是**正文**，透了不会露出壁纸，只会把两段字叠在一起。
 *
 * ## 那个浓度是怎么定的
 *
 * 壁纸是任意一张图，所以两端都要算：**纯黑**与**纯白**各一次。它上面先压着一层遮罩
 * （`--bg-mask`，亮档白 46%、暗档黑 52%），所以面底下不是"任意一张图"，而是被压过
 * 一半、色域已经收窄的那张。链条是：壁纸 → 遮罩 → 工作纸那层薄纱 → 文字。
 *
 * 两条判据，取更严的那条：
 *
 *  1. **正文不低于 AA（4.5:1）**——实算下界只有 0.09（亮）/ 0.11（暗），因为遮罩
 *     已经把两端拉到中间灰了。**这一条根本不是瓶颈**，照它取边界会得到一块"没有面"
 *     的屏幕，正文以下每一档都会塌到 2.x。
 *  2. **壁纸档不得比这一版的读区更淡**——读区此前刷的是 `--background` 的 40%，
 *     而它不透明时该是 `--card`：暗色档那两者差着一整级（纯黑 vs 11% 灰），
 *     亮壁纸下读区因此被顶到中灰，用户报的「对话区文字太浅」就是它。
 *     这一条的下界是 0.515，由**暗色档 + 纯白壁纸**给出。
 *
 * 取 0.52——边界，不是保守值：用户要的是看得见壁纸。
 *
 * ## 这三个数可调之后，这份用例守的是什么
 *
 * 遮罩的颜色与浓度、面板那层薄纱的浓度现在是用户调得动的（「外观 → 壁纸叠加」）。
 * **可调不等于这里可以放宽**：下面每一条守的仍然是**缺省**那一档，一个数都没动。
 * 用户自己把它拉过界是他的选择，而且他是实时看着调的；**没设过的人看到的必须与
 * 今天逐位相同**，那正是这份用例的职责，也是唯一诚实的划法。
 *
 * 缺省从此有两份写法：样式表里那一份与 `wallpaper-overlay.ts` 里给界面用的那一份
 * （滑块要有初值、「恢复默认」要回到哪儿）。两份就会漂，所以本文件最后一条与
 * `wallpaper-overlay.test.ts` 第一节各从一头对账。
 *
 * **守不住什么**：这是合成算术，不是渲染。透出来好不好看由实机截图说
 *（同一条坦白 `test/css-cascade.ts` 开头也写过）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { hexToChannel } from '@/shared/theme/skin.js';
import { DEFAULT_OVERLAY } from '@/shared/theme/wallpaper-overlay.js';

import { parseCss, winnerOf, type CssDeclaration } from '../../css-cascade.js';
import {
  MIN_TEXT_CONTRAST,
  compositeOver,
  contrastOfRgb,
  rgbOf,
  type Rgb,
} from './contrast-support.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

function sheet(relative: string): string {
  // CSS 模块的 `:global(...)` 只是个作用域标记，对层叠与选择器形状都不贡献什么。
  return readFileSync(path.join(SRC, relative), 'utf8').replace(/:global\(([^)]*)\)/gu, '$1');
}

const TOKENS = parseCss(sheet('shared/theme/tokens.css'));

/** 选择器里挂在根节点上的那些条件，在给定的根属性下成不成立。 */
function rootHolds(selector: string, attributes: Readonly<Record<string, string>>): boolean {
  if (!/^(?::root|html)/u.test(selector) || selector.includes(' ')) {
    return false;
  }
  return [...selector.matchAll(/\[([\w-]+)='([^']*)'\]/gu)].every(
    (pair) => attributes[pair[1] ?? ''] === pair[2],
  );
}

/** 给定一组根属性，某个 token 最终由哪一条声明给出。 */
function tokenOf(property: string, attributes: Readonly<Record<string, string>>): string {
  const candidates = TOKENS.declarations.filter(
    (one: CssDeclaration) =>
      one.property === property && one.media.length === 0 && rootHolds(one.selector, attributes),
  );
  const winner = winnerOf(candidates, TOKENS.layers);
  if (winner === undefined) {
    throw new Error(`${property} 在 ${JSON.stringify(attributes)} 下没有任何声明`);
  }
  return winner.value;
}

/**
 * 一条背景声明**挡掉多少光**：`transparent` 是 0，实色是 1，
 * `color-mix(… N%, transparent)` 是 N/100。
 *
 * 写 `color-mix` 而不是 `hsl(var(--card) / N)` 是有来历的：面板色收得下用户主题给的
 * alpha，通道串自己会带上一格，再套一层 `/ N` 会拼出 `hsl(H S% L% / A / N)`，
 * **整条声明作废**而且不报错（`skin.ts` 里那段裁决）。
 */
function opacityOf(value: string): number {
  if (value.trim() === 'transparent') {
    return 0;
  }
  const mixed = /color-mix\(\s*in srgb\s*,[^,]*?([\d.]+)%\s*,\s*transparent\s*\)/u.exec(value);
  return mixed === null ? 1 : Number(mixed[1]) / 100;
}

/**
 * 同上，但**先把 `var()` 一路展开到底**。
 *
 * 两种转接都要展开，各有一条来历——
 *
 *  1. **整条就是一个 `var()`**：把浮层那一格改写成 `var(--surface-content)`，字面值里
 *     既没有 `transparent` 也没有 `color-mix`，只看字面的判据会当它还是实色，而屏幕上
 *     它已经跟着透了。变异检验就是这么发现这条判据不够用的。
 *  2. **式子里嵌着一个 `var()`**：薄纱那一档的浓度现在是一格单独的 token
 *     （`--surface-veil-opacity`，用户在「外观 → 壁纸叠加」里改得动），式子写成
 *     `color-mix(…, hsl(var(--card)) var(--surface-veil-opacity), transparent)`。
 *     不展开的话 `opacityOf` 匹配不到百分比，直接回落成「实色」——**本文件下半段
 *     那两条对比度判据会拿着 1.0 去算，全绿，而屏幕上是 0.52**。这不是假设：
 *     改成这个形状之后，十五条里只有一条红了。
 */
function surfaceOpacityOf(property: string, attributes: Readonly<Record<string, string>>): number {
  return opacityOf(expandVars(tokenOf(property, attributes), attributes));
}

/** 把值里的每一个 `var(--x)` 换成它在这组根属性下的声明，直到不再有转接。 */
function expandVars(value: string, attributes: Readonly<Record<string, string>>): string {
  let current = value;
  for (let hop = 0; hop < 8 && current.includes('var('); hop += 1) {
    current = current.replace(/var\(\s*(--[\w-]+)\s*\)/gu, (whole, name: string) => {
      const candidates = TOKENS.declarations.filter(
        (one: CssDeclaration) =>
          one.property === name && one.media.length === 0 && rootHolds(one.selector, attributes),
      );
      return winnerOf(candidates, TOKENS.layers)?.value ?? whole;
    });
  }
  return current;
}

/**
 * 模块样式里那些自定义属性的落点，例如 `--card-surface-bg`。
 *
 * **不收集它们的话，连接器那张卡会被判成"根本没有底"**：它的底隔着一跳写在这个变量上
 *（`ui-material.css` 那条 hover 例外也读它，两处才不会各抄一份卡片底色），
 * 而 `background` 那一行的字面值只是 `var(--card-surface-bg)`。
 */
function localVariables(declarations: readonly CssDeclaration[]): ReadonlyMap<string, string> {
  const locals = new Map<string, string>();
  for (const one of declarations) {
    if (one.property.startsWith('--')) {
      locals.set(one.property, one.value);
    }
  }
  return locals;
}

/**
 * 一条模块样式里的背景值在给定根属性下**挡掉多少光**，`var()` 一路查到底：
 * 下一跳先在本表的自定义属性里找，找不到再去 `tokens.css`。
 *
 * **只看字面值的判据在这里不够用**——改完之后三张卡的 `background` 都是
 * `var(--surface-content)`，字面上既没有 `transparent` 也没有 `color-mix`，
 * 一个只认字面的判据会当它们还是实色，而屏幕上它们已经让开了。上一轮
 * `surfaceOpacityOf` 就是被变异检验逼出来的，这里是同一条路往模块样式延一段。
 */
function moduleOpacityOf(
  value: string,
  locals: ReadonlyMap<string, string>,
  attributes: Readonly<Record<string, string>>,
): number {
  let current = value;
  for (let hop = 0; hop < 8; hop += 1) {
    const reference = /^var\(\s*(--[\w-]+)\s*\)$/u.exec(current.trim());
    if (reference === null) {
      return opacityOf(current);
    }
    const name = reference[1] ?? '';
    current = locals.get(name) ?? tokenOf(name, attributes);
  }
  throw new Error(`${value} 的 var() 转接绕不出来`);
}

/** 某份模块样式里，某个选择器上某个属性最终由哪一条声明给出。 */
function ruleOf(relative: string, selector: string, property: string): string {
  const parsed = parseCss(sheet(relative));
  const winner = winnerOf(
    parsed.declarations.filter(
      (one) => one.selector === selector && one.property === property && one.media.length === 0,
    ),
    parsed.layers,
  );
  if (winner === undefined) {
    throw new Error(`${relative} 里 ${selector} 没有 ${property}`);
  }
  return winner.value;
}

const SCHEMES = ['light', 'dark'] as const;
const PAPERS: Readonly<Record<'black' | 'white', Rgb>> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
};

/**
 * 改动之前读区那层薄纱：`--background` 的 40%。**它是第 2 条判据的对照组**，
 * 所以写在这里而不是从样式表里读——样式表里已经没有它了。
 */
const PREVIOUS_VEIL = 0.4;

/**
 * **"不得更差"这句照字面取会无解**，所以判据分两半：
 *
 *  - 对照组**读不动**（低于 AA）的格子必须**真的变好**；
 *  - 对照组读得动的，改动后仍要读得动。
 *
 * 无解在哪：暗色档配纯黑壁纸时，对照组那层底合成出来就是纯黑，浅色文字压在上面本来
 * 就顶到天（19:1）——换成任何别的底都必然掉一点，而它掉到的仍是 17:1。把那一格算成
 * 回归，等于禁止任何改动；把它放宽成"只要还过 AA"，判据才落在真正会伤到人的地方。
 */
function expectNotWorse(after: number, baseline: number): void {
  if (baseline < MIN_TEXT_CONTRAST) {
    expect(after).toBeGreaterThan(baseline);
    return;
  }
  expect(after).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
}

interface Stack {
  readonly veil: Rgb;
  readonly text: (tier: number) => Rgb;
}

/**
 * 薄纱压的是哪一档底色——**从样式表里读，不在这里写第二份**。
 *
 * 这一格栽过：用例把它写死成 `--card`，而 `--surface-veil` 后来改读
 * `--background`，于是这里算的是一摞**屏幕上不存在的**颜色，两边却都绿着。
 */
function veilBaseToken(): string {
  const declared = tokenOf('--surface-veil', {});
  const named = /hsl\(\s*var\(\s*(--[\w-]+)\s*\)\s*\)/u.exec(declared)?.[1];
  if (named === undefined) {
    throw new Error(`认不出薄纱压的是哪一格：${declared}`);
  }
  return named;
}

/** 壁纸 → 遮罩 → 薄纱，算出文字实际压在哪个实色上。 */
function stackOf(
  scheme: (typeof SCHEMES)[number],
  paper: keyof typeof PAPERS,
  opacity: number,
  base?: string,
): Stack {
  const attributes = scheme === 'dark' ? { 'data-scheme': 'dark' } : {};
  const mask = tokenOf('--bg-mask', attributes);
  const maskAlpha = Number(/\/\s*([\d.]+)/u.exec(mask)?.[1] ?? '1');
  const masked = compositeOver(rgbOf(mask), maskAlpha, PAPERS[paper]);
  const veil = compositeOver(rgbOf(tokenOf(base ?? veilBaseToken(), attributes)), opacity, masked);
  const foreground = rgbOf(tokenOf('--foreground', attributes));
  return { veil, text: (tier) => compositeOver(foreground, tier, veil) };
}

describe('壁纸档下的内容层', () => {
  /**
   * **内容层的面在壁纸档不再自己刷一层不透光的底。**
   *
   * 底只由工作纸画一次（`layout.module.css` 的 `.main`），面各自让开——这是本仓治
   * 「壁纸透不出来」的既有解法（`.body` 那段注释），不是再补一条例外。
   */
  it('内容层的面在壁纸档不挡光，没有壁纸时仍是实色', () => {
    expect(surfaceOpacityOf('--surface-content', { 'data-bg-image': 'on' })).toBe(0);
    expect(surfaceOpacityOf('--surface-content', {})).toBe(1);
  });

  /**
   * **浮层不跟着透。** 它底下压的是正文不是壁纸，透了不会露出壁纸，只会把两段字
   * 叠在一起。
   *
   * 变异：把 `--material-background` 一起改成 `--surface-content`，这一条红。
   */
  it('浮层的底在壁纸档仍是全不透明', () => {
    for (const material of [
      '--material-background',
      '--material-thin-background',
      '--material-thick-background',
    ]) {
      expect(surfaceOpacityOf(material, { 'data-bg-image': 'on' })).toBe(1);
    }
  });

  /**
   * **用户点名那五处里有两处是组件库画的底**：定时任务的任务卡与插件页的卡片都走
   * antd `Card`，读的是 `colorBgContainer`。而模态、下拉、气泡读的是
   * `colorBgElevated`——两个通道正好分在两层上，所以这一刀切得下去。
   *
   * **`Table` 不在这里**：它那几档派生底是 antd 压在容器色上算出来的实色，容器色一透，
   * 算式把它当纯黑，表头会变成一条黑带（截图里抓到的）。那一处的让位落在样式表上。
   */
  it('组件库把卡片容器让给壁纸，浮层容器不让', () => {
    const withPaper = antdTheme('light', 14, true);
    const withoutPaper = antdTheme('light', 14, false);

    expect(withPaper.components?.Card?.colorBgContainer).toBe('transparent');
    expect(withPaper.token?.colorBgElevated).toBe(withoutPaper.token?.colorBgElevated);
    expect(withoutPaper.components?.Card?.colorBgContainer).toBe(withoutPaper.token?.colorBgBase);
    expect(withPaper.components?.Table?.colorBgContainer).toBeUndefined();
  });

  /**
   * **表格那一处让位落在表体与表头两个落点上，而且只在壁纸档。**
   *
   * 少一个落点，用户看到的仍是一张贴在壁纸上的白表；写成不分档的话，没有壁纸时表头
   * 会丢掉组件库给它的那点灰。
   *
   * 变异：删掉 `.ant-table-thead > tr > th` 那个落点，这一条红。
   */
  it('我的文件那张表在壁纸档把组件库刷的两层底一起让开', () => {
    const wallpaper = parseCss(sheet('features/library/ui/app-library.module.css'))
      .declarations.filter(
        (one) =>
          one.property === 'background' &&
          one.selector.includes("[data-bg-image='on']") &&
          one.value === 'var(--surface-content)',
      )
      .map((one) => one.selector);

    expect(wallpaper.some((one) => one.endsWith('.ant-table'))).toBe(true);
    expect(wallpaper.some((one) => one.includes('.ant-table-thead'))).toBe(true);
  });

  /**
   * **插件页那三个页签的卡片同样是内容层。**
   *
   * 用户第二轮点名的三处：外部 Agent 的三张 CLI 卡、连接器的六张卡、MCP 的服务卡。
   * 三处**都不是组件库画的底**（逐个量过：卡片元素自己那条模块规则就是唯一一层，
   * 祖先链上从 `.grid` 到 `body` 全是 `rgba(0, 0, 0, 0)`），所以判据落在模块样式上。
   *
   * **每份样式的落点形状不一样，所以逐份指名**：外部 Agent 与 MCP 直接写在
   * `background` 上，连接器隔着 `--card-surface-bg` 一跳（`ui-material.css` 那条
   * hover 例外也读它）。照抄一种形状会漏掉另一种。
   */
  it('插件页三个页签的卡片在壁纸档不挡光，没有壁纸时仍是实色', () => {
    const cards: readonly (readonly [string, string, string])[] = [
      ['features/external-agent/ui/external-agent.module.css', '.card', 'background'],
      ['features/connectors/ui/connector-center.module.css', '.card', '--card-surface-bg'],
      ['features/mcp/ui/mcp-center.module.css', '.card', 'background'],
    ];

    for (const [relative, selector, property] of cards) {
      const locals = localVariables(parseCss(sheet(relative)).declarations);
      const value = ruleOf(relative, selector, property);

      expect(moduleOpacityOf(value, locals, { 'data-bg-image': 'on' })).toBe(0);
      expect(moduleOpacityOf(value, locals, {})).toBe(1);
    }
  });

  /**
   * **卡片里的那些"井"不跟着透。**
   *
   * 输入框、下拉框底下压着的不是壁纸而是卡片自己让出去的那片空，透了就没有井沿了
   * ——用户看到的是一排只剩一圈描边的空框。这条裁决上一轮定在 `.composer`
   * 与 `.taskSearch` 上，这里照同一条走。
   *
   * 它同时是**这份改动唯一的护栏**：外部 Agent 那份样式里有三处 `hsl(var(--card))`，
   * 一次 sed 全替会把选择框与输入坞一起掀掉，而屏幕上不会有任何东西报错。
   */
  it('外部 Agent 那一页里的输入井在壁纸档仍是实色', () => {
    const relative = 'features/external-agent/ui/external-agent.module.css';
    const locals = localVariables(parseCss(sheet(relative)).declarations);

    for (const selector of ['.center select', '.composer']) {
      expect(
        moduleOpacityOf(ruleOf(relative, selector, 'background'), locals, {
          'data-bg-image': 'on',
        }),
      ).toBe(1);
    }
  });

  /**
   * **底由工作纸画一次，而且画的就是算出来的那一档。**
   *
   * 这一条守的是 token 与它唯一的消费者之间那一跳：浓度算得再对，`.main` 那条规则
   * 只要还写着自己那份字面值，屏幕上就是另一个数——而不会有任何东西报错。
   *
   * 变异：把那条规则写回 `hsl(var(--background) / 0.4)`，这一条红。
   */
  it('壁纸档下工作纸那层薄纱读的就是算出来的那一档', () => {
    const wallpaper = parseCss(sheet('shared/ui/layout.module.css')).declarations.filter(
      (one) =>
        one.property === 'background' &&
        one.selector.includes("[data-bg-image='on']") &&
        one.selector.endsWith('.main'),
    );

    expect(wallpaper).toHaveLength(1);
    expect(wallpaper[0]?.value).toBe('var(--surface-veil)');
  });

  /**
   * **接上了没有。** 用户点名的四份模块样式里，那几张面必须读同一个 token；
   * 哪一份漏掉，那一页的壁纸就还是透不出来——而屏幕上不会有任何东西报错。
   */
  it('用户点名的那几张面都读同一个 token，不再各写一份实色', () => {
    for (const relative of [
      'features/library/ui/app-library.module.css',
      'features/skill-catalog/ui/skill-cards.module.css',
      'features/skill-catalog/ui/asset-preview.module.css',
    ]) {
      const declarations = parseCss(sheet(relative)).declarations;
      // `var(--card)` 这一个 token，不是任何以它开头的名字：`--card-surface-bg`
      // 是卡片内部那颗按钮自己的槽，与面板色无关。
      const opaque = declarations.filter(
        (one) => one.property === 'background' && one.value.includes('var(--card)'),
      );

      expect(opaque).toHaveLength(0);
      expect(
        declarations.filter((one) => one.value.includes('var(--surface-content)')).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('壁纸档下的文字对比度', () => {
  const OPACITY = surfaceOpacityOf('--surface-veil', {});

  /**
   * 第 1 条判据。壁纸是任意一张图，两端都算：纯黑与纯白。**遮罩已经把两端拉向中间**，
   * 所以这一条在很低的浓度上就满足了——它是地板，不是选值的依据。
   */
  it('亮暗两档、壁纸最黑与最白两端，正文都不低于 AA', () => {
    for (const scheme of SCHEMES) {
      for (const paper of ['black', 'white'] as const) {
        const stack = stackOf(scheme, paper, OPACITY);

        expect(contrastOfRgb(stack.text(1), stack.veil)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
  });

  /**
   * 第 2 条判据：**缺省那一档与这一批改动之前逐位相同。**
   *
   * 这一条本来写的是「改动前读不动的地方都变好」——那时读区那层纱被换成了
   * `--card` 的 52%，判据自然是「新的不得比旧的差」。**用户看过实机之后要求退回旧的
   * 那一档**，于是那条判据的前提没有了：没有新旧可比，缺省就是旧的。
   *
   * 换成这一条之后它守的是另一件更要紧的事：**这一格不许再被谁顺手挪动**。
   * 浓度与底色两样都钉住——只钉浓度的话，把底色从 `--background` 换回 `--card`
   * 仍旧算「40%」，而屏幕上差着一整级明度。
   *
   * **AA 那条线仍由第 1 条守着**（正文四格全过）。正文以下那几档在亮色档配深壁纸时
   * 低于 AA，**那是这一批改动之前就有的状态**，不是这次退回引入的；它的账记在
   * `rules/ux-design-principles.md` §1.1「动作层降一档对比度」那条既有裁决上。
   * 用户现在可以在「外观 → 壁纸叠加」里自己把这一档抬上去。
   */
  it('薄纱缺省与这批改动之前逐位相同：同一档浓度、同一格底色', () => {
    expect(OPACITY).toBe(PREVIOUS_VEIL);
    expect(veilBaseToken()).toBe('--background');
  });

  /**
   * **可调之后这几条判据守的仍然是缺省，而缺省一格没动。**
   *
   * 上面两条算出来的每一个数，都建立在「薄纱 52%、遮罩亮 46% 暗 52%」之上。那三个数
   * 现在是用户拨得动的，于是「这几条到底在守哪一档」必须由一条用例说出来，
   * 而不是靠读者去猜。
   *
   * 顺带钉住**界面那一份缺省与样式表这一份是同一个数**：滑块的初值与「恢复默认」
   * 读的是 `DEFAULT_OVERLAY`，漂了的话用户一按「恢复默认」拿到的不是今天这一档。
   *
   * 变异：把 `--surface-veil-opacity` 改成 51%，这一条红（上面那条第 2 判据也红）。
   */
  it('这几条守的是缺省那一档，而界面用的缺省与样式表逐位相同', () => {
    expect(OPACITY).toBe(DEFAULT_OVERLAY.light.panelOpacity);
    expect(surfaceOpacityOf('--surface-veil', { 'data-scheme': 'dark' })).toBe(
      DEFAULT_OVERLAY.dark.panelOpacity,
    );

    for (const scheme of SCHEMES) {
      const attributes = scheme === 'dark' ? { 'data-scheme': 'dark' } : {};
      const mask = tokenOf('--bg-mask', attributes);

      expect(Number(/\/\s*([\d.]+)/u.exec(mask)?.[1] ?? Number.NaN)).toBe(
        DEFAULT_OVERLAY[scheme].maskOpacity,
      );
      expect(rgbOf(mask)).toEqual(rgbOf(`hsl(${hexToChannel(DEFAULT_OVERLAY[scheme].maskColor)})`));
    }
  });

  /**
   * **对话区那一档次要文字压在它真正的底上。**
   *
   * 用户原话：「对话区文字太浅、看不清。」这一档此前是
   * `color-mix(in srgb, hsl(var(--foreground)) 64%, hsl(var(--card)))`——它把底色
   * **写死成面板色**，而壁纸档下面板色底下是那层薄纱与壁纸，`--card` 那张不透明的纸
   * 一个像素都不在。于是：亮色档它朝白色调，真实的底却是中灰，文字与底一起往中间靠，
   * 两边挤在一处。
   *
   * 换成前景带透明度之后，合成的对象由浏览器在渲染时决定，也就是**屏幕上真正在它
   * 下面的那一层**；底真的是 `--card` 时两种写法逐位相同（`a×前景 + (1−a)×底`），
   * 所以缺省主题下这一格一个像素不动。
   *
   * 变异：把底色写回 `hsl(var(--card))`，这一条红。
   */
  it('对话区的次要文字不把底色写死成面板色', () => {
    const declaration = tokenOf('--conversation-secondary', {});
    const tier = Number(/--foreground\)\s*\/\s*([\d.]+)/u.exec(declaration)?.[1] ?? Number.NaN);

    expect(declaration).not.toContain('var(--card)');
    expect(tier).toBeGreaterThan(0);
    expect(tier).toBeLessThan(1);

    /** 改动前那条 `color-mix` 算出来的实色：朝一张并不在场的纸调。 */
    const assumedOn = (scheme: (typeof SCHEMES)[number]): Rgb => {
      const attributes = scheme === 'dark' ? { 'data-scheme': 'dark' } : {};
      return compositeOver(
        rgbOf(tokenOf('--foreground', attributes)),
        tier,
        rgbOf(tokenOf('--card', attributes)),
      );
    };

    for (const scheme of SCHEMES) {
      for (const paper of ['black', 'white'] as const) {
        const stack = stackOf(scheme, paper, OPACITY);

        expectNotWorse(
          contrastOfRgb(stack.text(tier), stack.veil),
          contrastOfRgb(assumedOn(scheme), stack.veil),
        );
      }
    }

    // **两种写法在亮色档配纯白壁纸时恰好相等**：那一格的薄纱合成出来就是 `--card`
    // 本身，混色写法猜对了底。真正分得出高下的是深色壁纸那一格——用户看见的也是它。
    const worst = stackOf('light', 'black', OPACITY);

    expect(contrastOfRgb(worst.text(tier), worst.veil)).toBeGreaterThan(
      contrastOfRgb(assumedOn('light'), worst.veil),
    );
  });
});
