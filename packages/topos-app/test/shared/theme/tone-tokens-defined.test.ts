/**
 * **进 `hsl()` 的每一个变量都得真的存在。**
 *
 * ## 用户报的现象
 *
 * 「展示详细内容的时候有的条目没有背景，导致渲染不对。」
 *
 * ## 根因
 *
 * `context-usage-popover.module.css` 里写着 `background: hsl(var(--tone-purple))`，而
 * 调色板上紫色那一档叫 `--tone-violet`——`--tone-purple` 从未定义过。
 *
 * **未定义的变量让整条声明作废**，而这正是它难查的地方：不是变成黑色或红色那种一眼
 * 看得见的错，是那条 `background` 整个不生效、静默回落到继承值。拼错一个 CSS 变量名
 * 不报错、不告警，`tsc` 与 eslint 都看不见它。
 *
 * ## 为什么只管进 `hsl()` / `rgb()` 的那些
 *
 * 这一类拼错的症状最隐蔽（整条声明作废、静默回落），而布局类变量（`--dock-height`
 * 之类）拼错通常当场看得见，且它们大多由运行时 `setProperty` 注入、在样式表里根本
 * 找不到定义——把它们一起扫会得到一张永远在过期的白名单。
 *
 * 颜色变量的合法来源只有三处，都在下面的 `definedColorVars()` 里列着。
 *
 * ## 判据落在"引用的都定义过"，不落在颜色值
 *
 * 断言色值是表现层（`topos/no-presentation-assertion` 也禁），而且色值本来就该随主题
 * 变。这里问的是**结构**：调色板是唯一的颜色入口（`rules/frontend-theming.md`），
 * 引用一个它没有的名字就是错的，与那个名字该是什么颜色无关。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { THEME_TOKEN_PROPERTIES } from '@/shared/theme/theme-tokens.js';
import { THEME_ROLES } from '@/shared/theme/theme.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

/** `src/` 底下所有样式表，**含子目录**——不递归的话新建一层就悄悄漏掉。 */
function cssFiles(): readonly string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.css'))
    .map((name) => path.join(SRC, name));
}

function textOf(file: string): string {
  return readFileSync(file, 'utf8');
}

/**
 * 颜色变量的三个合法来源：
 *
 *  1. 样式表里直接声明的（`--x: …`）；
 *  2. 主题角色（`THEME_ROLES`）——由 `applyAppearance` 在运行时写进根元素；
 *  3. 主题包可能写入的那一批（`THEME_TOKEN_PROPERTIES`，含九个 `--tone-*` 与 `--danger`）。
 *
 * 后两类在样式表里找不到声明，但它们**确实存在**；漏掉会把这份审计变成噪音。
 */
/**
 * **注释不算 CSS，两个方向都得剥掉它。**
 *
 * 这份审计此前扫的是原始文本，于是注释里提到的 token 两头都会被算数：
 *
 *  - 被当成**引用**——一段解释「这里原先写的是 `hsl(var(--x))`」的注释会把已经删掉的
 *    `--x` 报成缺失（这条是可见的假红，删 `--sidebar-surface` 时当场撞上）；
 *  - 被当成**定义**——这一头更危险：一个只出现在注释里的 `--x: …` 会让真正的引用变成
 *    假绿，而假绿没有任何人会发现。
 *
 * 所以剥一次，两个函数都用它。
 */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//gu, '');
}

/**
 * **第四类：由别的库在运行时写成行内样式的色值变量。**
 *
 * Shiki 高亮一次出两套色，写成每个 token 元素自己的 `--sdm-c`（亮）与 `--shiki-dark`
 * （暗）；Hyalite 则把当前玻璃表面的描边写成 `--hyalite-edge`。它们**按定义就不会出现
 * 在任何样式表的声明里**，与上面那两类（主题角色、主题包写入）是同一种情形——不收
 * 进来，这份审计会把一件正确的事报成缺失，而那正是它开头那段警告的「变成噪音」。
 *
 * **它们受这份审计保护的范围只有一半，别写过头**：在 `markdown.css` 里把名字拼错会被
 * 报出来（拼错的那个名字不在白名单里，于是落回「引用了一个没人定义的名字」）。但
 * **Shiki 自己改了变量名而 `markdown.css` 不跟着改**，这份审计察觉不到——旧名字还在
 * 白名单里，照样静默全绿。那一档要靠高亮本身的用例，不在这里。
 */
const RUNTIME_COLOR_VARS = ['--hyalite-edge', '--sdm-c', '--shiki-dark'];

function definedColorVars(): ReadonlySet<string> {
  const found = new Set<string>();
  for (const file of cssFiles()) {
    for (const match of withoutComments(textOf(file)).matchAll(/(--[a-z][\w-]*)\s*:/g)) {
      found.add(match[1] as string);
    }
  }
  for (const role of THEME_ROLES) {
    found.add(`--${role}`);
  }
  for (const property of THEME_TOKEN_PROPERTIES) {
    found.add(property);
  }
  for (const runtime of RUNTIME_COLOR_VARS) {
    found.add(runtime);
  }
  return found;
}

/**
 * 颜色变量的引用，带上出处——报错时要说得出是哪个文件。
 *
 * **两种形态都要认，只认第一种曾经漏掉一个承重 token。**
 *
 *  1. `color: hsl(var(--x))` —— 变量存的是 `H S% L%` 三元组，包在 `hsl()` 里用；
 *  2. `color: var(--x)` —— 变量本身就是一个完整颜色（`--sidebar-text-dim`、
 *     `--composer-border` 一类）。
 *
 * 此前只认第一种。后果是**第二种形态的 token 删掉之后没有任何一处会红**：实测把
 * `--sidebar-text-dim` 的亮暗两档定义整个删掉，全包 3430 条用例全绿，而八处
 * `color: var(--sidebar-text-dim)` 会整条声明作废、静默回落到继承值——「侧栏次要文字
 * 过 AA」那件事一个像素都不剩。对照：删 `--sidebar-surface`（走第一种形态）当场红。
 *
 * 第二种只认**颜色属性**（`color` / `background` / `border-color` / `fill` / `stroke`
 * 一类），不认所有 `var()`：尺度、时长、圆角那些不归这份审计管，收进来只会让它变噪音。
 */
const COLOR_PROPERTIES =
  '(?:color|background|background-color|border-color|border(?:-[a-z]+)*-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|text-decoration-color|caret-color|accent-color)';

function referencedColorVars(): readonly { readonly file: string; readonly name: string }[] {
  const out: { file: string; name: string }[] = [];
  const wrapped = /(?:hsla?|rgba?)\(\s*var\(\s*(--[a-z][\w-]*)/g;
  const bare = new RegExp(`${COLOR_PROPERTIES}\\s*:\\s*var\\(\\s*(--[a-z][\\w-]*)`, 'g');
  /*
   * **第三种形态：一个 token 的定义引用另一个 token**（`--tone: var(--tone-indigo)`、
   * `--composer-shadow: var(--shadow-sm)`）。
   *
   * 不收它的话，`tokens.css` 里那族 `[data-tone='…'] { --tone: var(--tone-…) }` 映射
   * **一条都不在审计里**——实测把其中一个改成 `var(--tone-indgo)`（少一个 `i`），
   * 这份审计两条全绿。而这份审计的文件头写着，它就是为 `--tone-purple` 拼错而生的：
   * 同一个拼错换一个位置就抓不到。
   */
  const chained = /^\s*--[a-z][\w-]*\s*:\s*var\(\s*(--[a-z][\w-]*)/gm;
  for (const file of cssFiles()) {
    const text = withoutComments(textOf(file));
    for (const pattern of [wrapped, bare, chained]) {
      for (const match of text.matchAll(pattern)) {
        out.push({ file: path.basename(file), name: match[1] as string });
      }
    }
  }
  return out;
}

describe('调色板是颜色的唯一入口', () => {
  it('样式里进 hsl() 的每个变量都定义过', () => {
    const defined = definedColorVars();
    const missing = referencedColorVars().filter((one) => !defined.has(one.name));

    expect(missing).toEqual([]);
  });

  /**
   * **这份审计自己得有牙。** 上面那条在两个集合都为空时同样是绿的——而那正是它悄悄
   * 失效的样子（正则改坏、目录挪走、`recursive` 被人拿掉）。这里钉住"确实扫到了东西"。
   */
  it('确实扫到了样式表与引用，不是在拿两个空集合比', () => {
    expect(cssFiles().length).toBeGreaterThan(20);
    expect(definedColorVars().size).toBeGreaterThan(20);
    expect(referencedColorVars().length).toBeGreaterThan(50);
  });
});
