import { type Appearance } from '@/shared/theme/appearance-types.js';
import { cssFontStack } from './font-stack.js';
import { hexToChannel, type SkinManifest } from './skin.js';

/**
 * 主题喂给界面的那几组 CSS token：字体、字号倍率、圆角、语义色调。
 *
 * ## 为什么它们不能和四个色值走同一条路
 *
 * 四个色值（`skinToChannels`）是**派生**的：主题给四个颜色，界面算出八个通道。
 * 这几组不是——它们是主题**直接说了算**的东西，没有派生关系，而且**可以整组不给**。
 * 「不给」这件事必须有一个明确的落法，否则就会出现下面那个真实的失败形态。
 *
 * ## 「没给就撤」是本模块的全部要害
 *
 * 内联样式压过一切。只写不撤的话，从一套带字体的主题换回内置样式之后，`--font-mono`
 * 还挂在 `html` 上，而 `tokens.css` 里那份缺省**永远轮不到生效**——用户看到的是
 * 「主题换回去了，但代码块还是那个奇怪的字体」，而没有任何一处报错。
 *
 * 所以 {@link THEME_TOKEN_PROPERTIES} 是一张**闭集**：每次调用先按这张表逐条撤，
 * 再写这一套主题给的那些。加一个新 token 而忘了加进这张表，会得到同一个 bug——
 * 有用例逐条钉着它（`theme-tokens.test.ts`）。
 *
 * 这与 `preview.seam` 那条本仓唯一做对了的纪律同源：**缺省一个都不接，不接的结果是
 * 明确的降级而不是错误。**
 */

/** 主题碰得到的圆角档位。`pill`（999px）不在里面：那是形状，不是尺寸选择。 */
const RADIUS_KEYS = ['chip', 'control', 'card', 'panel', 'modal'] as const;

/**
 * 语义色调。**九档 `--tone-*` 加上 `--danger`**，与 `tokens.css` 里那几条、以及
 * `agent-identity.ts` 的 `AGENT_TONES` 一一对应——多一档少一档三边一起改。
 */
const TONE_KEYS = [
  'slate',
  'blue',
  'violet',
  'teal',
  'amber',
  'green',
  'rose',
  'cyan',
  'indigo',
] as const;

/**
 * 本模块**可能写、也可能不写**的那些属性——也就是「主题给了才有」的那一批。
 * 撤的时候按这张表逐条来。
 *
 * **`--type-size` 不在里面**，因为它是**总是写**的：那是用户自己那一档字号，
 * 主题只是往上乘一个倍率。把它混进这张表，就等于说「摘掉主题之后字号也没有了」。
 *
 * 导出是为了让用例逐条断言「换回内置样式之后一个都不剩」——那条断言不能自己抄一份
 * 名单，抄的那份不会跟着实现一起改，于是它守的是一张过期的表。
 */
export const THEME_TOKEN_PROPERTIES: readonly string[] = Object.freeze([
  '--font',
  '--font-mono',
  ...RADIUS_KEYS.map((key) => `--radius-${key}`),
  ...TONE_KEYS.map((key) => `--tone-${key}`),
  '--danger',
]);

/** 字号的绝对兜底。倍率与用户那一档各自都有闸，这里守的是两者相乘之后。 */
const SIZE_FLOOR = 8;
const SIZE_CEILING = 48;

/**
 * 把一套主题的排版与色调写到根元素上。
 *
 * **`appearance` 是用户那一侧的偏好**（设置里那两格），主题在它之上做修饰：
 *
 *  - 字号：主题给的是**倍率**，乘在用户那一档上。用户把字号调大，主题的比例跟着放大
 *    ——两者是乘法不是覆盖。这个正交是刻意的：换主题不该带走用户调过的字号。
 *  - 正文字体：**用户调过的那一档压过主题**。设置里那一格是他看得见、改得动的东西，
 *    而主题的 `fonts.sans` 只是这套主题自带的默认。
 *  - 等宽字体：**主题说了算**，因为界面上根本没有让用户挑等宽字体的地方——
 *    这一条正是它存在的理由（此前 23 处写死在 13 个 CSS 文件里，完全不可调）。
 */
export function applyThemeTokens(
  root: HTMLElement,
  skin: SkinManifest,
  appearance: Appearance,
): void {
  for (const property of THEME_TOKEN_PROPERTIES) {
    root.style.removeProperty(property);
  }
  writeFonts(root, skin, appearance);
  root.style.setProperty('--type-size', `${String(sizeOf(skin, appearance))}px`);
  for (const key of RADIUS_KEYS) {
    const value = skin.radius?.[key];
    if (typeof value === 'number') {
      root.style.setProperty(`--radius-${key}`, `${String(value)}px`);
    }
  }
  writeTones(root, skin);
}

/**
 * 四个写入点**都要过 {@link cssFontStack}**。
 *
 * 用户填的与主题给的都是自由文本，而一个不合法的家族名（`OPPO Sans 4.0` 里的
 * `4.0` 以数字开头）会让**整条 `font-family` 当场作废**并静默回落到 UA 字体——
 * 界面上看起来就是「设了字体一点反应都没有」，而没有任何一处报错。
 */
function writeFonts(root: HTMLElement, skin: SkinManifest, appearance: Appearance): void {
  /*
   * 等宽字体的优先级与正文字体**逐字相同**：用户挑过就听用户的，没挑过才让主题给。
   * 判据同样是「它还等不等于内置缺省」（理由见下面正文那一段）。
   */
  const monoChosen = appearance.monoFont !== DEFAULT_MONO && appearance.monoFont !== '';
  if (monoChosen) {
    root.style.setProperty('--font-mono', cssFontStack(appearance.monoFont));
  }
  const mono = skin.fonts?.mono;
  if (mono !== undefined && mono !== '' && !monoChosen) {
    root.style.setProperty('--font-mono', cssFontStack(mono));
  }
  const sans = skin.fonts?.sans;
  /*
   * **「用户没挑过字体」这件事今天只判得出这一种形态**：界面状态里的字体总是有值的
   * （缺省填的是 `DEFAULT_APPEARANCE.font`），盘上那个 `undefined` 到不了这一层。
   *
   * 于是判据是「它还等于内置缺省」。一个刚好把字体手动设成那串内置缺省的用户会被
   * 主题盖过去——**这是一个已知的、说得出口的边界**，而它的代价只是一次字体不同；
   * 反过来（主题永远盖过用户）的代价是设置里那一格看起来坏了。
   */
  const chosen = appearance.font !== DEFAULT_SANS && appearance.font !== '';
  /*
   * **挑过就把它写下去——这一支曾经漏掉，于是设置里那一格完全不起作用。**
   *
   * 上面等宽字体那一半一直是对的（`monoChosen` 时写 `appearance.monoFont`），
   * 正文这一半却只拿 `chosen` 去挡主题、没有人再写。而 {@link THEME_TOKEN_PROPERTIES}
   * 每次调用先撤 `--font`，撤完没人写 ⇒ 回落到 `tokens.css` 的缺省：用户在设置里换
   * 什么字体都看不出变化，而同一屏的等宽字体换得动。
   *
   * 两处的注释当时都写着「优先级与正文字体逐字相同」——**说的相同，做的不同**，
   * 这一条就是把做的那一半补齐。
   */
  if (chosen) {
    root.style.setProperty('--font', cssFontStack(appearance.font));
  }
  if (sans !== undefined && sans !== '' && !chosen) {
    root.style.setProperty('--font', cssFontStack(sans));
  }
}

/**
 * 内置的正文字体栈。**必须与 `DEFAULT_APPEARANCE.font` 逐字相同**，
 * 而它写在这里而不是 import 过来，是因为 `appearance.ts` 反过来要 import 本模块——
 * 两个方向都连上就是一个循环。有用例钉着两者一致。
 */
const DEFAULT_SANS = 'ui-sans-serif, system-ui, sans-serif';

/** 与 `appearance.ts` 的 `DEFAULT_MONO` 逐字相同，同一条循环引用的理由。 */
const DEFAULT_MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace";

function sizeOf(skin: SkinManifest, appearance: Appearance): number {
  const scale = typeof skin.typeScale === 'number' ? skin.typeScale : 1;
  const scaled = Math.round(appearance.typeSize * scale);
  return Math.min(SIZE_CEILING, Math.max(SIZE_FLOOR, scaled));
}

/**
 * 色调转成 **HSL 通道串**（`240 100% 50%`），不是原样写十六进制。
 *
 * 组件写的是 `hsl(var(--tone) / 0.14)` 那种带透明度的形式——一个 `#0000FF` 塞进去
 * 得到的是 `hsl(#0000FF / 0.14)`，整条声明作废。而作废的现象是那块颜色**回到继承值**，
 * 不是报错。
 */
function writeTones(root: HTMLElement, skin: SkinManifest): void {
  const tones = skin.tones;
  if (tones === undefined) {
    return;
  }
  for (const key of TONE_KEYS) {
    const value = tones[key];
    if (typeof value === 'string') {
      root.style.setProperty(`--tone-${key}`, hexToChannel(value));
    }
  }
  if (typeof tones.danger === 'string') {
    root.style.setProperty('--danger', hexToChannel(tones.danger));
  }
}
