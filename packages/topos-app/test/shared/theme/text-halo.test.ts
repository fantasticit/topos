/**
 * **图片主题下，文字自带一层跟着字形走的局部底。**
 *
 * 用户原话：「部分背景下，文字过浅了，或者模糊了，参考 <iCSS #169> 能否改进文字效果」。
 *
 * ## 病灶是同一件事的两面
 *
 * 全仓的次要文字都写成 `hsl(var(--foreground) / α)`，而**半透明文字的颜色由它底下
 * 那一层决定**。壁纸档下那一层是「壁纸 → 遮罩 → 40% 的薄纱」，于是：
 *
 *  - **过浅**：同一档透明度压在不同壁纸上是不同的对比度。亮色档配深壁纸时
 *    0.72 档只剩 4.18，0.65 档 3.58——低于 AA。
 *  - **模糊**：花壁纸的高频细节按 (1−α) 的比例**透进字身**，字里字外携带同一套纹理，
 *    人眼就失去了字形边界。这不是渲染精度问题。
 *
 * ## 治法与它为什么在任意底色上成立
 *
 * 给字垫一层局部底（`text-shadow` 画的光晕，**不是描边**），颜色取薄纱那一格底色。
 * 它把「壁纸」这个变量从对比度算式里消掉：文字紧邻的那一圈底被拉回薄纱压到 100%
 * 时的样子，于是每一档在任意壁纸上都收敛到同一个数。
 *
 * **所以这份用例的主判据是「离散」而不是某一格的绝对值**——把某一格顶过 4.5 谁都做得到，
 * 难的是让它不再取决于壁纸。
 *
 * ## 不采纳 `mix-blend-mode: difference`
 *
 * 那篇文章自己写了「仅在黑白场景下效果最佳」。中灰 128 底下它是 1.014:1，而本仓读区
 * 底色恰恰落在中间调；按真实合成链算，保留颜色 token 用它在亮色档只剩 1.27～1.39:1，
 * **比不做任何事更糟**。整段裁决与数在
 * `openspec/changes/topos-text-on-wallpaper/design.md` §4。
 *
 * **守不住什么**：这是合成算术，不是渲染。局部底是一圈高斯衰减，这里算的是它在字形
 * 紧邻处的极限值——人眼判边界用的正是这一圈。好不好看由实机截图说。
 */
import { describe, expect, it } from 'vitest';

import { parseCss } from '../../css-cascade.js';
import {
  MIN_TEXT_CONTRAST,
  compositeOver,
  contrastOfRgb,
  rgbOf,
  type Rgb,
} from './contrast-support.js';
import {
  PAPERS,
  SCHEMES,
  attributesOf,
  sheet,
  stackOf,
  tokenOf,
  veilBaseToken,
  type Scheme,
} from './wallpaper-stack.js';

/** 薄纱缺省浓度，从样式表里读。 */
const VEIL_OPACITY =
  Number(/([\d.]+)%/u.exec(tokenOf('--surface-veil-opacity', {}))?.[1] ?? Number.NaN) / 100;

/**
 * `tokens.css` 里那几档文字透明度，**从样式表里点出来的真实档位**。
 * 正文 1.0 到时间戳 0.28，中间几档是 `--sidebar-text-dim` / `--conversation-secondary`
 * 与各模块里那些出现次数最多的。
 */
const TIERS = [1, 0.72, 0.65, 0.62, 0.56, 0.55, 0.5, 0.45, 0.28] as const;

/** 局部底的一层：偏移、模糊半径、颜色取哪一格 token、压得多实。 */
interface HaloLayer {
  readonly offsetX: string;
  readonly offsetY: string;
  readonly blur: number;
  readonly token: string;
  readonly alpha: number;
}

/** 把 `--text-halo` 的值拆成一层一层。认不出的写法直接抛，不静默当成零层。 */
function haloLayers(value: string): readonly HaloLayer[] {
  const pattern =
    /(-?[\d.]+px|0)\s+(-?[\d.]+px|0)\s+([\d.]+)px\s+hsl\(\s*var\(\s*(--[\w-]+)\s*\)\s*\/\s*([\d.]+)\s*\)/gu;
  const layers = [...value.matchAll(pattern)].map((one) => ({
    offsetX: one[1] ?? '',
    offsetY: one[2] ?? '',
    blur: Number(one[3]),
    token: one[4] ?? '',
    alpha: Number(one[5]),
  }));
  if (layers.length === 0) {
    throw new Error(`认不出的局部底写法：${value}`);
  }
  return layers;
}

/**
 * 几层局部底**逐层压在薄纱上**，算出字形紧邻处那一圈底的实色。
 *
 * 顺序照浏览器画阴影的顺序（后写的在下），每一层各带**自己声明的那格颜色**。
 * 这一步原先写成「取薄纱底色 × 有效不透明度 `1 − Π(1−αᵢ)`」——同色时两者逐位相同，
 * 但那个写法**读不到声明里到底写了哪个颜色**：把光晕换成 `--foreground` 时下面
 * 两条对比度判据全绿。变异检验当场逮到，于是判据挪到这一层。
 */
function haloBackdrop(
  layers: readonly HaloLayer[],
  attributes: Readonly<Record<string, string>>,
  veil: Rgb,
): Rgb {
  return [...layers]
    .reverse()
    .reduce(
      (back, one) => compositeOver(rgbOf(tokenOf(one.token, attributes)), one.alpha, back),
      veil,
    );
}

const WALLPAPER = { 'data-bg-image': 'on' } as const;

function haloOf(scheme: Scheme): readonly HaloLayer[] {
  return haloLayers(tokenOf('--text-halo', { ...WALLPAPER, ...attributesOf(scheme) }));
}

/** 某一档文字在某张壁纸上，垫了局部底之后对它紧邻那一圈底的对比度。 */
function contrastWithHalo(scheme: Scheme, paper: keyof typeof PAPERS, tier: number): number {
  const stack = stackOf(scheme, paper, VEIL_OPACITY);
  const attributes = attributesOf(scheme);
  const local = haloBackdrop(haloOf(scheme), attributes, stack.veil);
  return contrastOfRgb(
    compositeOver(rgbOf(tokenOf('--foreground', attributes)), tier, local),
    local,
  );
}

/** 同一档文字压在薄纱那一格底色上——也就是薄纱压到 100% 时的样子。 */
function designContrast(scheme: Scheme, tier: number): number {
  const attributes = attributesOf(scheme);
  const paper = rgbOf(tokenOf(veilBaseToken(), attributes));
  return contrastOfRgb(
    compositeOver(rgbOf(tokenOf('--foreground', attributes)), tier, paper),
    paper,
  );
}

describe('壁纸档下文字的局部底', () => {
  /**
   * **没有壁纸时这一层不存在，而且是逐字节不存在。**
   *
   * `none` 正是 `text-shadow` 的初值，所以计算样式与「根本没写这条声明」逐字节相同。
   * 这一条是整份改动的前提：用户没设壁纸时看到的必须与今天一模一样。
   *
   * 变异：把 `:root` 那一格改成光晕，这一条红。
   */
  it('没有壁纸时局部底是 text-shadow 的初值', () => {
    for (const scheme of SCHEMES) {
      expect(tokenOf('--text-halo', attributesOf(scheme))).toBe('none');
    }
  });

  /**
   * **局部底的形状**：零偏移（是光晕不是投影）、颜色取薄纱那一格底色。
   *
   * 颜色这一条不是形式要求。取别的色会看见一圈**亮度与周围不同的晕**，
   * 而取薄纱自己的底色时它读作「这一小块纸更实了一点」，不是一圈光。
   * 取 `--card` 还另有一坑：面板色收得下用户主题给的 alpha，
   * `hsl(var(--card) / N)` 会拼成四段，**整条作废且不报错**（`skin.ts` 那段裁决）。
   *
   * 变异：给任一层加上偏移，或把颜色换成 `--card`，这一条红。
   */
  it('局部底是零偏移的光晕，颜色取薄纱那一格底色', () => {
    for (const scheme of SCHEMES) {
      const layers = haloOf(scheme);

      expect(layers.length).toBeGreaterThanOrEqual(2);
      for (const layer of layers) {
        expect([layer.offsetX, layer.offsetY]).toEqual(['0', '0']);
        expect(layer.token).toBe(veilBaseToken());
        expect(layer.blur).toBeGreaterThan(0);
      }
    }
  });

  /**
   * **接上了没有。**
   *
   * 判据是**一一对应**：`layout.module.css` 里每一处画 `var(--surface-veil)` 的选择器，
   * 都必须同时读 `var(--text-halo)`。有薄纱的地方才有局部底——漏掉侧栏那一处的话，
   * 侧栏文字照旧被壁纸切断，而屏幕上不会有任何东西报错。
   *
   * 变异：从那条规则里删掉 `text-shadow` 一行，这一条红。
   */
  it('画薄纱的每一处表面都同时读局部底', () => {
    const parsed = parseCss(sheet('shared/ui/layout.module.css'));
    const veiled = parsed.declarations
      .filter((one) => one.property === 'background' && one.value === 'var(--surface-veil)')
      .map((one) => one.selector);
    const haloed = new Set(
      parsed.declarations
        .filter((one) => one.property === 'text-shadow' && one.value === 'var(--text-halo)')
        .map((one) => one.selector),
    );

    expect(veiled.length).toBeGreaterThan(0);
    for (const selector of veiled) {
      expect(haloed.has(selector)).toBe(true);
    }
  });

  /**
   * **对照组：不治的话，这几格是真的读不动。**
   *
   * 没有这一条，上面那些"改后全过"就只是在描述一个也许本来就成立的世界。
   *
   * **中灰那一格是这一轮新抓到的**：上一轮只算了纯黑与纯白两端，而遮罩恰恰把两端
   * 往中间拉——0.65 档在中灰壁纸上是 4.47，卡在 AA 线下。它与
   * `control/rules/ux-design-principles.md` §1.1「动作层降一档对比度」那条既有裁决**来源不同**：
   * §1.1 说的是正文以下那几档在无壁纸时就偏低，这一格是**壁纸额外扣的**。
   */
  it('对照组：不垫局部底时，亮色档这几格低于 AA', () => {
    const bare = (paper: keyof typeof PAPERS, tier: number): number => {
      const stack = stackOf('light', paper, VEIL_OPACITY);
      return contrastOfRgb(stack.text(tier), stack.veil);
    };

    for (const tier of [0.72, 0.65, 0.62]) {
      expect(bare('black', tier)).toBeLessThan(MIN_TEXT_CONTRAST);
    }
    expect(bare('gray', 0.65)).toBeLessThan(MIN_TEXT_CONTRAST);
    expect(bare('gray', 0.62)).toBeLessThan(MIN_TEXT_CONTRAST);
  });

  /**
   * **主判据：同一档文字的对比度不再取决于壁纸。**
   *
   * 三张壁纸取纯黑、**中间调**与纯白。改前亮色档 0.62 这一档在三者上是
   * 3.35 / 4.11 / 4.77（跨度 1.42 倍）；垫上局部底之后跨度必须收进 2%。
   *
   * 这一条才是「在任意底色上成立」的含义——difference 正是在这里失败的
   * （它在两端 21:1、在中间调 1.014:1，跨度 20 倍）。
   *
   * 变异：把有效不透明度砍掉一半（去掉一层），这一条红。
   */
  it('三种壁纸下同一档文字的对比度收敛到同一个数', () => {
    for (const scheme of SCHEMES) {
      for (const tier of TIERS) {
        const across = Object.keys(PAPERS).map((paper) =>
          contrastWithHalo(scheme, paper as keyof typeof PAPERS, tier),
        );

        expect(Math.max(...across) / Math.min(...across)).toBeLessThanOrEqual(1.02);
      }
    }
  });

  /**
   * **收敛到的那个数，就是薄纱压到 100% 时的那个数。**
   *
   * 上一条只说了"三张壁纸一致"，一致到一个错的数上它照样绿。这一条钉住落点。
   *
   * 变异：把光晕颜色换成 `--card`（同一族、只差一级明度）——**上一条仍绿**
   *（三张壁纸依旧一致），只有这一条红。换成 `--foreground` 时两条一起红。
   */
  it('收敛到的是薄纱压满时的那一档', () => {
    for (const scheme of SCHEMES) {
      for (const tier of TIERS) {
        for (const paper of Object.keys(PAPERS)) {
          const ratio =
            contrastWithHalo(scheme, paper as keyof typeof PAPERS, tier) /
            designContrast(scheme, tier);

          expect(Math.abs(ratio - 1)).toBeLessThanOrEqual(0.03);
        }
      }
    }
  });

  /**
   * **收益：正文到 0.62 这几档，在任意壁纸上都过 AA。**
   *
   * 0.56 及以下**改后仍低于 AA**，这里不假装它们过了——它们在无壁纸时就低于 AA
   *（`control/rules/ux-design-principles.md` §1.1），本改动只保证壁纸不再额外扣一笔。
   */
  it('正文到 0.62 这几档在三种壁纸上都不低于 AA', () => {
    for (const scheme of SCHEMES) {
      for (const tier of [1, 0.72, 0.65, 0.62]) {
        for (const paper of Object.keys(PAPERS)) {
          expect(
            contrastWithHalo(scheme, paper as keyof typeof PAPERS, tier),
          ).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        }
      }
    }
  });

  /**
   * **不走「让背景参与合成」那一族。**
   *
   * `mix-blend-mode` 与 `backdrop-filter` 在 `topos-hig-global-ux` 里整套撤过；
   * `-webkit-text-stroke` 是这一轮实渲否掉的（描边以字形轮廓为中心、一半向内，
   * 13px 中文字腔被吃掉约三成——正是用户抱怨的「模糊」那一项）。
   *
   * 判的是**声明**不是文本：这三个词在注释里出现过，扫字面会误红。
   */
  it('主题层不出现混合模式、背景滤镜与文字描边', () => {
    for (const relative of ['shared/theme/tokens.css', 'shared/ui/layout.module.css']) {
      const properties = parseCss(sheet(relative)).declarations.map((one) => one.property);

      for (const banned of ['mix-blend-mode', 'backdrop-filter', '-webkit-text-stroke']) {
        expect(properties).not.toContain(banned);
      }
    }
  });
});
