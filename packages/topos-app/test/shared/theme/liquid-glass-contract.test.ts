/**
 * 内置风格「液态玻璃」的两条硬契约。
 *
 * ## 为什么这两条要单独守，而不是并进 `primary-button-contrast.test.ts`
 *
 * 那一份守的是 **antd 那条通道**：`colorPrimary` 接到 `--brand`，测的是
 * `surface.brand`。而液态玻璃的主按钮**根本不走那条路**——`liquid-glass.css` 里用
 * `html[data-native-style='liquid-glass'] :where(.ant-btn-primary)` 直接把
 * `background` 覆盖掉了。
 *
 * 后果实测：改造前那条 `aurora → orbit` 渐变配白字，两端分别只有 4.13:1 与 4.11:1，
 * **低于 WCAG AA 的 4.5:1**，而 `primary-button-contrast.test.ts` 全绿——因为它守的
 * 那条通道确实没问题。同一件事两条路，门禁只守住了其中一条，这正是本仓反复吃过的形态。
 *
 * ## 为什么读 CSS 文件而不是渲染后取计算值
 *
 * 这些值是 CSS 自定义属性，没有任何 TS 模块碰得到它们；而 jsdom 不实现
 * `backdrop-filter` 与自定义属性的层叠解析，渲染一遍取到的也不是真值。
 * 读源文件是唯一说得准的那条路，`library-preview-overflow.test.ts` 用的是同一手法。
 *
 * ## 断言的是判据，不是色值
 *
 * 两条都不写「必须等于某个颜色」——那是 `topos/no-presentation-assertion` 拦的东西，
 * 也确实不该测。这里测的是**对比度达不达标**与**渐变里有没有够不着的字面量**，
 * 换一版配色它们照样成立。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  matchesRoot,
  parseCss,
  specificityOf,
  winnerOf,
  type CssDeclaration,
} from '../../css-cascade.js';
import { MIN_TEXT_CONTRAST, contrastOf } from './contrast-support.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');
const CSS = readFileSync(path.join(srcDir, 'shared/theme/liquid-glass.css'), 'utf8');

/**
 * **antd 交互态规则的特异度**：
 * `:where(.css-hash).ant-btn:not(:disabled):not(.ant-btn-disabled):hover`
 * ——`:where()` 记 0，后面三档各记一，合计 0-4-0。想在 hover 上说了算就得高过它。
 */
const ANTD_INTERACTIVE_SPECIFICITY = [0, 4, 0] as const;

/**
 * 取某个选择器块里的一条自定义属性。
 *
 * 选择器按**原文**匹配，因为亮色那一档是靠多一个属性选择器区分的
 * （`[data-scheme='light']`），模糊匹配会把两个块混成一个。
 */
function customProperty(selector: string, property: string): string {
  const start = CSS.indexOf(`${selector} {`);
  expect(start, `找不到选择器块：${selector}`).toBeGreaterThanOrEqual(0);
  const block = CSS.slice(start, CSS.indexOf('\n}', start));
  const matched = new RegExp(`${property}:\\s*([^;]+);`).exec(block);
  expect(matched, `${selector} 里没有 ${property}`).not.toBeNull();
  return (matched?.[1] ?? '').trim();
}

const DARK = ":root[data-native-style='liquid-glass']";
const LIGHT = ":root[data-native-style='liquid-glass'][data-scheme='light']";

const PARSED = parseCss(CSS);

/**
 * **层叠之后谁赢**，而不是「文件里写了什么」。
 *
 * 用 `test/css-cascade.ts`——它的文件头逐字写着自己就是为这个坑造的：
 * 「旧那条审计正是栽在这上面，媒体查询不加特异度，而它根本没算特异度」。
 * 比对字面值的写法看不出「亮色块把整个无障碍媒体块压掉了」，而那正是本轮
 * review 抓到的真缺陷。
 *
 * `:root` 换成 `html` 只用于**匹配**：`matchesRoot` 只认 `html[a='b']` 那一档形态。
 * **特异度仍按原始选择器算**（`winnerOf` 内部自己取 `declaration.selector`）——
 * 这两者不能混：`:root[x]` 是 [0,2,0]（伪类+属性），`html[x]` 是 [0,1,1]（属性+元素）。
 */
function cascadeWinner(
  property: string,
  attributes: Readonly<Record<string, string>>,
  activeMedia: readonly string[],
): CssDeclaration | undefined {
  const candidates = PARSED.declarations.filter(
    (declaration) =>
      declaration.property === property &&
      matchesRoot(declaration.selector.replace(/^:root/, 'html'), attributes) &&
      declaration.media.every((condition) => activeMedia.includes(condition)),
  );
  return winnerOf(candidates, PARSED.layers);
}

const REDUCE = '(prefers-reduced-transparency: reduce)';
const GLASS = { 'data-native-style': 'liquid-glass' } as const;

describe('液态玻璃：主操作按钮的字看得见', () => {
  /*
   * 亮暗各测一次。**只测一种是不够的**：强调色在两档下是两个独立取值，
   * 而白字是同一个——测暗的过了不代表亮的也过。
   */
  /*
   * **用层叠赢家取值，不按选择器块去抠。**
   *
   * `--glass-accent-text` 只在暗色块声明一次，亮色档靠自定义属性的继承拿到它——
   * 按块抠会得到「亮色档没有这一项」的错误结论，而真实层叠里它是有的。
   */
  for (const [label, attributes] of [
    ['暗色', GLASS],
    ['亮色', { ...GLASS, 'data-scheme': 'light' }],
  ] as const) {
    /*
     * **底与字都从 CSS 读**，一个都不硬编码。
     *
     * 上一版把字色写死成白，于是「字色改成什么」没有任何断言——把
     * `--glass-accent-text` 改成近黑，64 条全绿。那正是这轮要消灭的缺陷形状，
     * 只是搬到了新 token 上。
     */
    it(`${label}档：常态的底与字对比度达到 ${String(MIN_TEXT_CONTRAST)}:1`, () => {
      const accent = cascadeWinner('--glass-accent', attributes, [])?.value ?? '';
      const text = cascadeWinner('--glass-accent-text', attributes, [])?.value ?? '';

      expect(contrastOf(text, accent)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });

    for (const state of ['--glass-accent-hover', '--glass-accent-active'] as const) {
      it(`${label}档：${state} 的底与字对比度达到 ${String(MIN_TEXT_CONTRAST)}:1`, () => {
        const background = cascadeWinner(state, attributes, [])?.value ?? '';
        const text = cascadeWinner('--glass-accent-text', attributes, [])?.value ?? '';

        expect(contrastOf(text, background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      });
    }
  }

  /**
   * 主按钮必须用强调色，不能回去用背景氛围色。
   *
   * 这一条守的是「背景要弱、主操作要强，两个相反的要求不能共用一个 token」：
   * 共用之后，任何一次压低背景氛围都会顺带把主操作压暗，而对比度那条测试要到
   * 下一次跑才发现——那时改的人已经不知道自己动了按钮。
   */
  it('主按钮取强调色，而不是背景极光', () => {
    const start = CSS.indexOf('.ant-btn-primary)');
    expect(start, '找不到主按钮的规则').toBeGreaterThanOrEqual(0);
    const rule = CSS.slice(start, CSS.indexOf('}', start));

    expect(rule).toContain('--glass-accent');
    expect(rule).not.toContain('--glass-aurora');
  });
});

describe('液态玻璃：背景渐变在两种颜色模式下都够得着', () => {
  /**
   * 改造前 `linear-gradient` 三站里只有中间一站走变量，两端写死
   * `hsl(258 44% 11%)` / `hsl(286 42% 10%)`。亮色覆盖块换掉 `--glass-canvas`
   * 却够不着那两端，于是亮色模式的背景是「左上近黑深紫 → 中间浅带 → 右下深紫」。
   *
   * 判据写成「渐变里不许出现够不着的字面量」而不是「必须等于某几个变量」：
   * 后者会把配色钉死，而真正的要求是**换模式时每一站都跟着走**。
   */
  it('linear-gradient 的每一站都是主题变量', () => {
    const matched = /linear-gradient\(([^;]+)\)/.exec(CSS);
    expect(matched, '找不到背景的 linear-gradient').not.toBeNull();
    const gradient = matched?.[1] ?? '';

    // 角度那一站（145deg）不是颜色，其余每一段都必须引用变量。
    const stops = gradient
      .split(',')
      .map((part) => part.trim())
      .filter((part) => !/^[\d.]+deg$/.test(part));

    expect(stops.length).toBeGreaterThan(0);
    for (const stop of stops) {
      expect(stop, `渐变里有够不着的颜色字面量：${stop}`).toContain('var(--');
    }
  });

  /** 亮色档必须自己给出渐变两端，否则它拿到的仍是暗色那两站。 */
  for (const property of ['--glass-canvas-far', '--glass-canvas-near']) {
    it(`亮色档覆盖了 ${property}`, () => {
      expect(customProperty(LIGHT, property)).not.toBe('');
    });
  }
});

describe('液态玻璃：降低透明度偏好下仍然可用', () => {
  /**
   * **亮暗两档都要查**——这一条是 review 抓出来的真缺陷。
   *
   * 降级块从前只写 `:root[data-native-style='liquid-glass']`（0-2-0），压不过亮色块
   * `:root[...][data-scheme='light']`（0-3-0），而媒体查询不加特异度。后果不是
   * 「降级没生效」：`--glass-blur` 因为亮色块没声明而照常置 `none`，于是亮色档拿到
   * **半透明面板 + 无模糊**，正文直接压在渐变上，比不理会这条偏好更难读。
   *
   * 判据写成「层叠赢家来自降级块」而不是「文件里有 none」：后者在缺陷存在时照样全绿
   * （实测把降级块的 surface 改成 0.3，旧写法 0 条红）。
   */
  for (const [label, attributes] of [
    ['暗色', GLASS],
    ['亮色', { ...GLASS, 'data-scheme': 'light' }],
  ] as const) {
    it(`${label}档：面板转不透明且关掉模糊`, () => {
      const surface = cascadeWinner('--glass-surface', attributes, [REDUCE]);
      const blur = cascadeWinner('--glass-blur', attributes, [REDUCE]);
      const blurStrong = cascadeWinner('--glass-blur-strong', attributes, [REDUCE]);

      expect(surface?.media, '--glass-surface 的层叠赢家不在降级块里').toContain(REDUCE);
      expect(blur?.value.trim()).toBe('none');
      expect(blurStrong?.value.trim()).toBe('none');
    });
  }

  /**
   * 三档表面**都要转不透明**，而且要查到值上。
   *
   * 只断言「赢家来自降级块」是不够的：把降级块的 alpha 改成 0.3，赢家照样是它，
   * 测试照样绿——而用户拿到的仍是半透明面板。这条盲区是第一版新测试实测出来的
   * （那个变异 0 条红），补上之后才杀得掉。
   *
   * 阈值取 0.9：这条偏好的语义是「别让我看穿」，具体取 0.94 还是 0.98 是配色，
   * 「基本不透明」是契约。
   */
  const MIN_OPAQUE = 0.9;
  for (const [label, attributes] of [
    ['暗色', GLASS],
    ['亮色', { ...GLASS, 'data-scheme': 'light' }],
  ] as const) {
    for (const property of [
      '--glass-surface',
      '--glass-surface-soft',
      '--glass-surface-strong',
    ] as const) {
      it(`${label}档：${property} 由降级块接管且基本不透明`, () => {
        const winner = cascadeWinner(property, attributes, [REDUCE]);
        expect(winner?.media, `${property} 的层叠赢家不在降级块里`).toContain(REDUCE);

        const alpha = /\/\s*([\d.]+)\s*\)/.exec(winner?.value ?? '');
        expect(alpha, `${property} 的值里读不出透明度：${String(winner?.value)}`).not.toBeNull();
        expect(Number(alpha?.[1])).toBeGreaterThanOrEqual(MIN_OPAQUE);
      });
    }
  }
});

describe('液态玻璃：主按钮的底与字由同一条规则接管', () => {
  /**
   * **底设了，字也必须设**——`antd-theme.ts:90-95` 那条裁决的普遍形式，
   * 也是本轮 review 抓到的最严重一条。
   *
   * antd 的 `primaryColor` 按 `surface.brand` 的亮度在近黑/近白之间二选一，而这里用
   * CSS 把按钮底换成了 `--glass-accent`，antd 对此一无所知。暗色档 brand 由 `#C084FC`
   * 派生（近白），antd 于是给**近黑字**——实测压在靛紫底上只有 3.37:1，比改造前的
   * 4.23:1 还差。只接底不接字，就是这个下场。
   *
   * 这条规则能赢是算过的：antd 6 的字色规则是 `:where(.css-hash).ant-btn`，
   * `:where()` 特异度为 0，实际只有 0-1-0；本规则 `html[data-native-style] :where(...)`
   * 是 0-1-1，压得过。
   */
  /**
   * **hover / active 也要接管，而且要赢得过 antd。**
   *
   * 上一版的 hover 规则写成 `:where(...)`（0-1-1），压不过 antd 的 0-4-0，
   * **一次都没生效过**：hover 那一刻底翻成 antd 的浅薰衣草、字翻成近黑，
   * 与常态的靛紫底白字整个反转。而 spec 那条「底色与文字由同一处接管」
   * 没有状态限定词，hover 直接违反它。
   *
   * 判据钉在**特异度**上而不是「规则长什么样」，这样换个等价写法不会误报。
   *
   * **它守不住什么**：`ANTD_INTERACTIVE_SPECIFICITY` 是写死在这里的常量，没有一处
   * 从 antd 推导。antd 哪天把自己的规则写得更高，这条**不会红，会静默失效**——
   * 要堵这个口子得去 dump antd 注入的规则实算，成本不小，当前不做。
   */
  it('hover / active 规则里每一个选择器的特异度都高过 antd', () => {
    /*
     * **选择器从 `parseCss` 拿，不手工定位。**
     *
     * 前两版都用 `CSS.indexOf(...)` 找规则起点，结果把三个选择器里被改坏的那一个
     * 正好跳过去了——变异实测 0 条红，两次都是。`parseCss` 已经把逗号拆成一条一条，
     * 每条自带自己的 selector，漏不掉。
     */
    const interactive = PARSED.declarations.filter(
      (declaration) =>
        declaration.property === 'background-color' &&
        /--glass-accent-(?:hover|active)/.test(declaration.value),
    );

    expect(interactive.length, '交互态规则至少要覆盖 hover 与 active').toBeGreaterThanOrEqual(3);
    const [antdIds, antdClasses, antdElements] = ANTD_INTERACTIVE_SPECIFICITY;
    for (const declaration of interactive) {
      const [ids, classes, elements] = specificityOf(declaration.selector);
      const wins =
        ids > antdIds ||
        (ids === antdIds && classes > antdClasses) ||
        (ids === antdIds && classes === antdClasses && elements > antdElements);

      expect(
        wins,
        `选择器 ${declaration.selector} 的特异度 ${String([ids, classes, elements])} 压不过 antd 的 0-4-0`,
      ).toBe(true);
    }
  });

  /** 交互态必须用 background-color 而不是简写——简写会把 background-image 一并清掉。 */
  it('hover / active 同时接管底与字，且不用 background 简写', () => {
    const at = CSS.indexOf('.ant-btn-primary:not(:disabled)');
    const rule = CSS.slice(at, CSS.indexOf('}', at));

    expect(rule).toMatch(/background-color:\s*hsl\(var\(--glass-accent-hover\)\)/);
    const activeAt = CSS.indexOf(':active');
    const activeRule = CSS.slice(activeAt, CSS.indexOf('}', activeAt));
    expect(activeRule, '按下去要与指向区分开，否则点击没有反馈').toMatch(
      /background-color:\s*hsl\(var\(--glass-accent-active\)\)/,
    );
    expect(rule).toMatch(/\bcolor:\s*hsl\(var\(--glass-accent-text\)\)/);
    expect(rule, '交互态用了 background 简写，会把 background-image 清成 none').not.toMatch(
      /\bbackground:\s/,
    );
  });

  it('主按钮规则同时声明 background 与 color', () => {
    const start = CSS.indexOf('.ant-btn-primary)');
    expect(start, '找不到主按钮的规则').toBeGreaterThanOrEqual(0);
    const rule = CSS.slice(start, CSS.indexOf('}', start));

    expect(rule, '主按钮只接管了底，没接管字').toMatch(
      /\bcolor:\s*hsl\(var\(--glass-accent-text\)\)/,
    );
    expect(rule).toMatch(/\bbackground:\s*hsl\(var\(--glass-accent\)\)/);
  });
});

describe('液态玻璃：边缘表达厚度', () => {
  /**
   * spec 写了 SHALL 就得有证据。这条 MODIFIED Requirement 原本**零覆盖**——
   * 把两处 `inset 0 -1px 0 var(--glass-shade)` 全删掉，主题测试照样全绿。
   *
   * 判据是**结构**不是色值：上缘接光、下缘背光这两条内阴影必须同时在，
   * 具体取什么颜色是配色，由 `--glass-highlight` / `--glass-shade` 各自决定。
   */
  for (const [label, selector] of [
    ['暗色', DARK],
    ['亮色', LIGHT],
  ] as const) {
    it(`${label}档：阴影同时含顶部高光与底部暗边`, () => {
      const shadow = customProperty(selector, '--glass-shadow');

      expect(shadow, '缺顶部高光').toContain('inset 0 1px 0 var(--glass-highlight)');
      expect(shadow, '缺底部暗边，边缘就只是一个描了边的矩形').toContain(
        'inset 0 -1px 0 var(--glass-shade)',
      );
    });
  }
});

describe('液态玻璃：材质按空间层级分工', () => {
  /**
   * 强浮层必须有自己的一档高度，不能继续与普通卡片、输入和文本按钮共用
   * `--glass-shadow`。这条只守「两种空间角色已拆开」，不钉阴影数值或像素。
   */
  it('浮层使用独立高度，且普通内容与控件不会拿到它', () => {
    const floatShadow = cascadeWinner('--glass-float-shadow', GLASS, [])?.value ?? '';
    expect(floatShadow, '浮层没有独立于普通内容面的高度').not.toBe('');

    const elevated = PARSED.declarations.filter(
      (declaration) =>
        declaration.property === 'box-shadow' &&
        declaration.value.includes('var(--glass-float-shadow)'),
    );
    expect(elevated.length, '没有任何浮层接入独立高度').toBeGreaterThan(0);

    for (const declaration of elevated) {
      expect(declaration.selector).not.toMatch(
        /\.(?:ant-card|ant-input|ant-btn-text|ant-btn-icon-only)\b/,
      );
    }
  });
});
