/**
 * **液态玻璃的参数只许有一处定义，且亮暗各算一遍。**
 *
 * 这条审计管不了"好不好看"——那要眼睛看，无头环境里做不到。它管的是三件在代码里
 * 就能判真假、且历史上真的出过事的结构性事实：
 *
 *  1. **参数不许散落。** `--danger` 当初被两个 module.css 各抄一遍，于是换皮肤时那两处
 *     红原样不动。玻璃的参数比颜色还多（模糊、饱和、色调、高光、边缘、投影、各档填充），
 *     抄第二份只是时间问题。所以规定：`glass-surfaces.css` 里**一个色值/半径字面量都不许有**，
 *     所有 `var(--glass-*)` 都必须在 `tokens.css` 里定义过。
 *
 *  2. **暗色档不是亮色档的副本。** 旧实现的暗色玻璃就是"白色调低透明度"，叠在暗壁纸上
 *     得到一块脏灰。按 Apple 的说法玻璃在暗色下是**换一套**（色调翻深、外圈暗边换亮边、
 *     投影加狠），不是同一套值调参数。这里钉住"这几档在两个块里都写了、且值不一样"。
 *
 *  3. **控件那一档不许长出 backdrop。** 这一条同时是 Apple 的层次规则
 *     （avoid glass on glass）和我们的性能预算（每层 backdrop 每帧重采背景）。
 *     形态很具体：谁给按钮 / 输入框挂上 `backdrop-filter`，一屏上的层数就没有上界了。
 *
 * 它拦不住有人把参数调丑，但拦得住参数重新变成两份、暗色重新变成亮色的复制品、
 * 以及 backdrop 从控件那一档长回来。
 *
 * **另外两条审计在别处，别在这里重复**：层叠算不算得对（无障碍压不压得过暗色档）
 * 在 `glass-cascade.test.ts`；一屏上到底有几个 backdrop 盒子在
 * `glass-backdrop-budget.test.tsx`——那一条必须从 DOM 侧数，数选择器文本是数不出来的。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function read(name: string): string {
  return readFileSync(path.join(srcDir, name), 'utf8');
}

/** 注释里写满了色值与出处链接，审计前必须先去掉，否则全是误报。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** 取一条选择器的声明块正文。找不到即 undefined——调用方据此判"规则没了"。 */
function blockOf(css: string, selector: string): string | undefined {
  const at = css.indexOf(selector);
  if (at < 0) {
    return undefined;
  }
  const open = at + selector.length - 1;
  const close = css.indexOf('}', open);
  return close < 0 ? undefined : css.slice(open + 1, close);
}

/** 把声明块拆成 `自定义属性 -> 值`。值里有逗号和换行，但没有分号，按分号切即可。 */
function customPropsOf(block: string): Map<string, string> {
  const props = new Map<string, string>();
  for (const piece of block.split(';')) {
    const at = piece.indexOf(':');
    const name = piece.slice(0, at).trim();
    if (at > 0 && name.startsWith('--')) {
      props.set(
        name,
        piece
          .slice(at + 1)
          .trim()
          .replace(/\s+/g, ' '),
      );
    }
  }
  return props;
}

/** 扁平地取出 `选择器 { 声明 }` 对；`@media` 前言会被跳过，里面的规则照样取到。 */
function rulesOf(css: string): readonly { readonly selector: string; readonly body: string }[] {
  const rules: { selector: string; body: string }[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? '').trim().replace(/\s+/g, ' ');
    if (!selector.startsWith('@')) {
      rules.push({ selector, body: match[2] ?? '' });
    }
  }
  return rules;
}

const LIGHT_BLOCK = "html[data-glass='on'] {";
const DARK_BLOCK = "html[data-glass='on'][data-scheme='dark'] {";

/**
 * 暗色下**必须各调一遍**的档位。挑的都是"照搬亮色就一定不成立"的那几个：
 * 色调层要翻深、镜面要压暗、外圈暗边在黑底上等于没有、黑影在黑底上同理。
 */
const MUST_DIFFER = [
  '--glass-tint',
  '--glass-tint-thick',
  '--glass-specular-top',
  '--glass-rim',
  '--glass-shadow',
  '--glass-shadow-thick',
  '--glass-overlay-fill',
  '--glass-content-fill',
] as const;

describe('液态玻璃的 token', () => {
  const tokens = stripComments(read('tokens.css'));
  const surfaces = stripComments(read('glass-surfaces.css'));

  it('面的定义里没有任何字面量——颜色、模糊半径、饱和度都只能来自 token', () => {
    const literals = [
      { what: '十六进制色', pattern: /#[0-9a-fA-F]{3,8}\b/g },
      { what: 'rgb()/rgba()', pattern: /\brgba?\(/g },
      // `hsl(var(--x) / .5)` 是取 token，`hsl(0 0% 100% / .5)` 才是字面量。
      { what: '写死通道的 hsl()', pattern: /\bhsla?\(\s*[\d.]/g },
      { what: '写死半径的 blur()', pattern: /\bblur\(\s*[\d.]/g },
      { what: '写死倍数的 saturate()', pattern: /\bsaturate\(\s*[\d.]/g },
    ];
    const found = literals.flatMap((kind) =>
      [...surfaces.matchAll(kind.pattern)].map((hit) => `${kind.what}: ${hit[0]}`),
    );

    expect(found).toEqual([]);
  });

  it('投影只写 token 或 none——高光与阴影是玻璃的主要参数，最容易被就地抄一份', () => {
    const values = [...surfaces.matchAll(/box-shadow\s*:\s*([^;}]+)/g)].map((hit) =>
      (hit[1] ?? '').trim(),
    );

    expect(values.length).toBeGreaterThan(0);
    expect(values.filter((value) => !/^(none|var\(--glass-[a-z-]+\))$/.test(value))).toEqual([]);
  });

  it('引用到的每一个 --glass-* 都在 tokens.css 里定义过', () => {
    const used = new Set(
      [...surfaces.matchAll(/var\((--glass-[a-z-]+)\)/g)].map((hit) => hit[1] ?? ''),
    );
    const defined = new Set(
      [...tokens.matchAll(/(--glass-[a-z-]+)\s*:/g)].map((hit) => hit[1] ?? ''),
    );

    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((name) => !defined.has(name))).toEqual([]);
  });

  /*
   * **折射滤镜的两头必须对得上。**
   *
   * 这条引用被当死代码删过一次，理由是"打在空透明 div 上，`SourceGraphic` 是空的，
   * 所以输出是空"。那条理由**实验证伪了**：Chromium 里元素的 `filter` 会作用在
   * `backdrop-filter` 已经算出的背景图上——同构对照（同一张滤镜图、同样 `inset: 0`
   * 的空透明 div、同样 `backdrop-filter`、外层同样 `isolation: isolate`，只差一条
   * `filter` 引用）在真 Chrome 里左边条纹被扭成液态形状，右边只是被模糊的直条纹。
   * 删掉它 = 在 Windows 的 WebView2 上删掉唯一的折射效果。
   *
   * 而这条引用的失效方式是**安静的**：CSS 里写一个不存在的 filter id，浏览器不报错、
   * 不回退，那一层就是什么都不画。所以两头一起钉：CSS 引到的 id 必须真的定义在
   * `LiquidGlass.tsx` 里。`appearance-wire.test.tsx` 钉的是另一半——那张 SVG 真的
   * 挂进了产线 DOM（光有定义没渲染同样是白搭）。
   */
  it('CSS 引到的折射滤镜 id 真的定义在 LiquidGlass.tsx 里', () => {
    const referenced = [...tokens.matchAll(/url\(#([\w-]+)\)/g)].map((hit) => hit[1] ?? '');
    const declared = new Set(
      [...read('LiquidGlass.tsx').matchAll(/<filter[\s\S]*?id="([\w-]+)"/g)].map(
        (hit) => hit[1] ?? '',
      ),
    );

    expect(referenced.length).toBeGreaterThan(0);
    expect(referenced.filter((id) => !declared.has(id))).toEqual([]);
  });

  it('折射走 token，effect 层不许直接写死 url()——无障碍那一档要关得掉它', () => {
    const effect = blockOf(tokens, "html[data-glass='on'] [data-glass-layer='effect'] {") ?? '';

    expect(effect).toMatch(/filter:\s*var\(--glass-refraction\)/);
  });

  it('亮暗两套都在，且该各调一遍的档位真的调了——暗色不是亮色的副本', () => {
    const light = customPropsOf(blockOf(tokens, LIGHT_BLOCK) ?? '');
    const dark = customPropsOf(blockOf(tokens, DARK_BLOCK) ?? '');

    expect(light.size).toBeGreaterThan(0);
    const missing = MUST_DIFFER.filter((name) => !light.has(name) || !dark.has(name));
    expect(missing).toEqual([]);
    const copied = MUST_DIFFER.filter((name) => light.get(name) === dark.get(name));
    expect(copied).toEqual([]);
  });

  /*
   * **控件配方里不许出现 `backdrop-filter`。**
   *
   * 这一条替掉的是一条同义反复：旧写法筛出"选择器文本里含 `[data-liquid-glass]`
   * 或 `[data-scroll-pane]`"的规则，再断言它们不挂 backdrop——那些规则本来就是为
   * 关掉 backdrop 写的，所以**永远绿**。它想守的不变量（"所有滚动区都挂了
   * `data-scroll-pane`"）实测根本不成立：设置面板是一个 antd `Modal`，两个
   * `overflow-y: auto` 里的每颗按钮各挂一层 18px，数量随模型数 / 主题数线性增长。
   *
   * 真正有区分力的判据在 `test/glass-backdrop-budget.test.tsx`——从**渲染出来的
   * DOM 那一侧**数一屏上有多少个 `backdrop-filter ≠ none` 的盒子，并钉住这个数
   * 不随列表长度变。这里留的是同一条规则的**源码侧**一半：控件那几档选择器
   * （`.ant-btn` / `.ant-input` / `.ant-select-selector`）不许再长出 backdrop。
   * 两条一起看：DOM 侧管"一屏上有几个"，这一条管"别再从控件那一档长回来"。
   */
  it('控件配方一律不挂 backdrop——玻璃不叠玻璃，且盒子数量没有上界', () => {
    const controls = rulesOf(surfaces).filter((rule) =>
      /\.ant-btn|\.ant-input|\.ant-select-selector/.test(rule.selector),
    );

    expect(controls.length).toBeGreaterThan(0);
    const leaked = controls
      .filter((rule) => /backdrop-filter\s*:/.test(rule.body))
      .map((rule) => rule.selector);
    expect(leaked).toEqual([]);
  });
});
