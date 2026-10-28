/**
 * 主题清单的 **schema**：今天那十个字段，加上本轮补的四组，再加色板上那个可选通道。
 *
 * ## 为什么校验集中在这一个模块
 *
 * 同一份判定有两个调用方，而它们服务的对象不同：
 *
 *  - `store.ts` 是**写盘前的最后一道守卫**，服务客户端——界面发来的东西已经过了一遍
 *    表单，它只需要知道「合不合法」；
 *  - `check.ts` 服务**模型**——拒绝要说清是哪一项不对，否则它会把字段挨个换一遍重试。
 *
 * 两处各写一遍的后果本仓已经吃过一次：同一片目录两条路两个答案，而没有任何一处会红。
 * 所以判定只有这一份，两边各自决定怎么把它交出去（抛，还是返回一句话）。
 *
 * ## 加的四组各自守什么——「今天不加会怎样」
 *
 * | 加 | 今天不加会怎样 |
 * | --- | --- |
 * | `fonts.sans` / `fonts.mono` | 等宽字体在 13 个 CSS 文件里各写了一遍共 23 处，**完全不可调**。这是「同一件事写 23 遍」的教科书形态 |
 * | `typeScale` | 字号今天是全局偏好、不随主题走。**那个正交是刻意的**（换主题不带走用户调过的字号），所以这一条是**可选覆盖**：给了就在用户那个数上乘一下，不给一个字不动 |
 * | `radius` | 六个 `--radius-*` 全写死在 `tokens.css`，主题碰不到 |
 * | `tones` | 主题今天只喂得动 8 个 CSS 通道，其余几十个（`--danger`、9 个 `--tone-*`）全写死 |
 *
 * 色板那一侧后补的 `accentAlt` 走同一条落法（见 {@link OPTIONAL_CHANNELS}）：**可选，
 * 不给就退回今天的派生结果**，因此同样不动版本号。
 *
 * **不抬 `schemaVersion`**：四组全是可选的加法，旧清单一个字不改照样读得出来，
 * 而抬版本会让所有已经躺在用户盘上的 `theme.json` 当场变成「未来版本」被拒收。
 * 协议 v1 那条「加东西只准抬次版本」说的是同一件事。
 *
 * ## 颜色本身的判定不在这里
 *
 * 那一份在 `color.ts`：认得几种写法、哪个通道收得下透明度、落盘规范成什么样，是同一
 * 件事的三个面。本模块只答「这张表上该有哪些键、缺一个算不算错」。
 */
import { ALPHA_CHANNELS, colorProblem, contrastRatio, normalizeColor } from './color.js';

/**
 * 一条字体栈的字符上限。
 *
 * 它要原样写进一条 CSS 自定义属性，因此长度是**攻击面而不是风格问题**：没有上限时，
 * 一份手改的 `theme.json` 可以往这里塞几 MB，而 Chromium 对自定义属性的值有 2 MiB
 * 硬上限，超了**整条声明被静默丢弃**——现象是「字体没生效，一个错都不报」。
 * 120 个字符装得下任何一条正经的后备链（本仓最长那条是 44 个字符）。
 */
export const MAX_FONT_STACK = 120;

/**
 * 字号倍率的上下闸。
 *
 * 它**乘在用户自己调过的字号上**（`DesktopAppearance.typeSize`，10–32px），不是接管它。
 * 所以闸要按「乘完之后还看得清」定：0.8 乘最小档 10px 得 8px，还认得出；1.4 乘最大档
 * 32px 得 45px，一屏放不下几个字但仍然是用户自找的。再往外就不是排版偏好，
 * 是把界面弄到不可用——而主题一旦生效，用户连改回来的入口都点不到。
 */
export const TYPE_SCALE_MIN = 0.8;
export const TYPE_SCALE_MAX = 1.4;

/**
 * 圆角上限（像素）。
 *
 * 64 是「还读得出是个圆角」的那一档：再大，一张卡片就变成了胶囊，而胶囊那一档
 * （`--radius-pill: 999px`）本来就有自己的 token，不该由主题从这条路上偷偷造出来。
 */
export const MAX_RADIUS = 64;

/**
 * 主题碰得到的圆角档位。
 *
 * **`pill` 刻意不在里面**：那一档是「把两头收成半圆」这个形状本身（999px），不是一个
 * 尺寸选择。开给主题的话，一份把它设成 4px 的主题会让所有胶囊按钮变成方片，
 * 而用户看到的是「这个主题把按钮弄坏了」。
 */
export const RADIUS_KEYS = ['chip', 'control', 'card', 'panel', 'modal'] as const;

/**
 * 语义色调。九档 `--tone-*` 加上 `--danger`。
 *
 * 档位与 `tokens.css` 里那九条、以及 app 的 `AGENT_TONES` 一一对应，**多一档少一档
 * 三边一起改**。`danger` 混在同一张表里而不是单开一个字段：它在界面上就是第十档色调
 * （图标、细边、一行小字），分成两个字段只会让主题作者问「为什么红色要单独写」。
 */
export const TONE_KEYS = [
  'slate',
  'blue',
  'violet',
  'teal',
  'amber',
  'green',
  'rose',
  'cyan',
  'indigo',
  'danger',
] as const;

/**
 * 色板上**必填**的那四个通道。
 *
 * 导出是为了让 `check.ts` 用同一张表逐项点名——它从前自己抄了一份，而一张抄来的
 * 名单不会跟着这里一起改。
 */
export const REQUIRED_CHANNELS = ['accent', 'secondary', 'surface', 'text'] as const;

/**
 * 色板上**可选**的那些通道。
 *
 * `accentAlt` 是**第二强调色**。界面那一侧 `accent` 与 `brand` 本来就是两个独立的
 * role，**但那个位置从来没被填过第二个值**——内置材质与用户主题两格填的都是同一个
 * 颜色。（这里一度写成「内置材质给的是不同值」，那是把「亮档 vs 暗档」读成了
 * 「accent vs brand」。）**两个 token 的位置，一个颜色可填**。压测的 50 份外部主题里，50 份的作者
 * 都另挑了一个第二强调色（与主色的中位距离 65.8），没有一个认为它可以等于主色。
 *
 * **可选，不给就退回今天的行为**（`brand` 仍等于 `accent`）：与 `ThemeExtras` 那四组
 * 同一条落法，也与 `preview.seam` 那条纪律同源——缺省一个都不接，不接的结果是明确的
 * 降级而不是错误。
 */
export const OPTIONAL_CHANNELS = ['accentAlt'] as const;

export type OptionalChannel = (typeof OPTIONAL_CHANNELS)[number];

/** 一份色板：必填那四个，加上可选的那些。 */
export interface Palette extends PaletteExtras {
  readonly accent: string;
  readonly secondary: string;
  readonly surface: string;
  readonly text: string;
}

/** 色板上可选通道的那一半。**缺省一律不出现这个键**，理由同 `pickThemeExtras`。 */
export type PaletteExtras = Partial<Record<OptionalChannel, string>>;

/**
 * 壁纸安全区的档位。
 *
 * **只有 `left` 一档要让**，因为这扇窗上只有左边压着一条侧栏。收成一个枚举而不是
 * 一个布尔，是给「哪天右边也长出一条」留的位置——那一天加的是一个档，不是把
 * `safeAreaLeft: true` 再复制一个 `safeAreaRight`。
 */
export const SAFE_AREAS = ['none', 'left'] as const;

export type SafeArea = (typeof SAFE_AREAS)[number];

/**
 * 壁纸构图：主体在图上的哪一点，以及要不要把那一点让开侧栏。
 *
 * **它是 `hero` 的邻居而不是它的子字段**。裁决原文写的是 `hero.focusX`，但本仓的
 * `hero` 从头到尾是一个**字符串**——线上是工作区里那张图的路径、盘上是
 * `hero.png` 这个文件名、界面里是一段 data URL。一个字符串挂不下三个数，
 * 而把它改成「字符串或对象」会让三条路各自多一次形状判断。
 *
 * **落到屏幕上是 `background-position`**：壁纸由 `applyAppearance` 直接设在根元素的
 * `background-image` 上，不是一个 `<img>`，所以不是 `object-position`。
 *
 * 两个轴各自可缺省，缺的那个按正中算——也就是今天那条写死的
 * `background-position: center`。
 *
 * **后三格不是构图而是叠加**（遮罩与面板那两层），住在同一张表上是因为它们与焦点
 * 同一个量纲：**都是这张图自己的合成参数**。用户原话是「不同的图片要不同颜色的
 * mask 和不透明度」——换一张壁纸该跟着换一套，所以它们不是一格全局设置，
 * 也就没有理由另起一张表。
 *
 * 三格各自可缺省，缺的那格落回界面样式表里那一档（`tokens.css`：遮罩亮 白 46% /
 * 暗 黑 52%，面板 52%）。
 */
export interface HeroComposition {
  readonly focusX?: number | undefined;
  readonly focusY?: number | undefined;
  readonly safeArea?: SafeArea | undefined;
  /** 压在壁纸上那一层的颜色，`#RRGGBB`。**不带透明度**，浓度由 `maskOpacity` 说了算。 */
  readonly maskColor?: string | undefined;
  /** 那一层压得多实，0 到 1。越大壁纸越淡。 */
  readonly maskOpacity?: number | undefined;
  /** 工作区里的面板压得多实，0 到 1。越大壁纸透出得越少。 */
  readonly panelOpacity?: number | undefined;
}

/** 构图上认得的那几个键。闭集，理由同 {@link paletteExtrasProblem}。 */
const COMPOSITION_KEYS = [
  'focusX',
  'focusY',
  'safeArea',
  'maskColor',
  'maskOpacity',
  'panelOpacity',
] as const;

/**
 * 落在 0 到 1 闭区间里的那几格，以及越界时那句话的后半段。
 *
 * **每一格各说各的**：焦点是位置，叠加那两格是浓度。一句笼统的「必须是 0 到 1」会让
 * 作者知道自己错了却不知道这一格到底是什么，而这份判定的全部价值就是点名。
 */
const UNIT_NOTES: Readonly<Record<string, string>> = {
  focusX: '它是主体在这张图上的位置，0 是左/上边，1 是右/下边。',
  focusY: '它是主体在这张图上的位置，0 是左/上边，1 是右/下边。',
  maskOpacity: '它是压在壁纸上那一层有多实，0 是不压，1 是把壁纸整个盖住。',
  panelOpacity: '它是工作区里的面板有多实，0 是完全让开壁纸，1 是把壁纸整个盖住。',
};

export type RadiusKey = (typeof RADIUS_KEYS)[number];
export type ToneKey = (typeof TONE_KEYS)[number];

/** 主题给的两条字体栈。**各自可缺省**：只想换等宽字体的主题不必把正文字体也抄一遍。 */
export interface ThemeFonts {
  readonly sans?: string | undefined;
  readonly mono?: string | undefined;
}

export type ThemeRadius = Partial<Record<RadiusKey, number>>;
export type ThemeTones = Partial<Record<ToneKey, string>>;

/** 可覆盖的语义颜色闭集；结构尺寸、原始色与材质强度不在这里。 */
export const ALIAS_KEYS = [
  'background',
  'foreground',
  'muted',
  'accent',
  'card',
  'border',
  'brand',
  'subtle',
] as const;
export type AliasKey = (typeof ALIAS_KEYS)[number];
export type ThemeAliases = Partial<
  Record<AliasKey, { readonly light: string; readonly dark: string }>
>;

/** 本轮补的这几组。**全都可选**，一条不给就是今天的行为。 */
export interface ThemeExtras {
  readonly fonts?: ThemeFonts | undefined;
  readonly typeScale?: number | undefined;
  readonly radius?: ThemeRadius | undefined;
  readonly tones?: ThemeTones | undefined;
  readonly heroComposition?: HeroComposition | undefined;
  readonly aliases?: ThemeAliases | undefined;
}

/**
 * 字体栈里**绝对不许出现**的字符。
 *
 * 这个值要拼进 `root.style.setProperty('--font-mono', value)`。分号能在一条声明后面
 * 再起一条；花括号能闭掉当前规则块；`url(` 能把一次换肤变成一次出网请求
 * （盘上那份 `theme.json` 是用户手改得到的，也可能是模型写的）。
 *
 * 白名单（"只许字母数字逗号空格引号连字符"）看着更稳，但它会拒掉合法的
 * CJK 字体名与带点的家族名，而被拒的现象是「我设的字体没生效」——那正是这条
 * 校验最不该产生的东西。所以走黑名单，且黑名单只收真的能改变语法的那几个。
 */
const FONT_FORBIDDEN = /[;{}()<>\\]|url\s*\(|@import|expression/i;

/**
 * 一条字体栈能不能用。**返回一句话，不抛**——两个调用方都要把它交给别人看
 * （模型或界面），而抛异常会把「哪一项不对」压成一句 stack trace。
 *
 * `field` 由调用方给（`fonts.sans` / `fonts.mono`），因为同一条判定服务两个字段，
 * 而不点名的一句「字体栈非法」会让模型把两个都换一遍。
 */
export function fontStackProblem(field: string, value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return `${field} 不能是空的：写进去等于把字体设成空，界面会退回浏览器默认，而不是主题默认。`;
  }
  if (value.length > MAX_FONT_STACK) {
    return `${field} 超过 ${String(MAX_FONT_STACK)} 个字符（收到 ${String(value.length)}）：那不是一条字体栈。`;
  }
  if (FONT_FORBIDDEN.test(value)) {
    return `${field} 含有分号、括号或 url()：它要原样写进一条 CSS 声明，这些字符能拼出第二条声明。只写字体名，用逗号分隔。`;
  }
  return undefined;
}

/** 字号倍率落不落在闸内。**乘在用户调过的字号上**，所以越界即一屏字看不清。 */
export function typeScaleProblem(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return `typeScale 必须是一个有限的数（收到 ${String(value)}）。`;
  }
  if (value < TYPE_SCALE_MIN || value > TYPE_SCALE_MAX) {
    return (
      `typeScale 只能在 ${String(TYPE_SCALE_MIN)} 到 ${String(TYPE_SCALE_MAX)} 之间（收到 ${String(value)}）。` +
      '它是乘在用户自己调过的字号上的倍率，不是字号本身——越界之后整屏字看不清，而用户连改回来的入口都点不到。'
    );
  }
  return undefined;
}

/**
 * 圆角表。**整数像素**，且不认识的档位**报错而不是安静忽略**。
 *
 * 安静忽略的现象是「我明明设了它没生效」，而主题作者会把值改来改去试到放弃——
 * 那正是 `check.ts` 逐项点名要消灭的那种沉默。
 */
export function radiusProblem(value: unknown): string | undefined {
  const entries = entriesOf(value, 'radius');
  if (typeof entries === 'string') {
    return entries;
  }
  for (const [key, raw] of entries) {
    if (!(RADIUS_KEYS as readonly string[]).includes(key)) {
      return `radius 里没有 ${key} 这一档，认得的是：${RADIUS_KEYS.join(' / ')}。`;
    }
    if (typeof raw !== 'number' || !Number.isInteger(raw)) {
      return `radius.${key} 必须是整数像素（收到 ${String(raw)}）：半个像素的圆角在两倍屏上是一条毛边。`;
    }
    if (raw < 0 || raw > MAX_RADIUS) {
      return `radius.${key} 只能在 0 到 ${String(MAX_RADIUS)} 之间（收到 ${String(raw)}）。`;
    }
  }
  return undefined;
}

/**
 * 语义色调表。档位闭集，**不收透明度**——色调底下是面板，透出来的是一层说不清的
 * 混色，而只有面板底下是壁纸（见 `color.ts` 的 `ALPHA_CHANNELS`）。
 *
 * 写法上认得 `colorProblem` 那四种，但**落盘一律是六位**（见 {@link pickTones}）：
 * 收得宽、存得窄，界面那一侧才只需要认一种。
 */
export function toneProblem(value: unknown): string | undefined {
  const entries = entriesOf(value, 'tones');
  if (typeof entries === 'string') {
    return entries;
  }
  for (const [key, raw] of entries) {
    if (!(TONE_KEYS as readonly string[]).includes(key)) {
      return `tones 里没有 ${key} 这一档，认得的是：${TONE_KEYS.join(' / ')}。`;
    }
    const problem = colorProblem(`tones.${key}`, raw, false);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}

/**
 * 壁纸构图。**两个轴各自落在 0~1 的闭区间里**，两端都算数：0 与 1 是「主体贴着
 * 这条边」，是一份正经的构图，不是越界。
 *
 * **越界报错而不是夹到边上**：夹了之后作者看到的是「我填的 1.4 变成了 1」，
 * 而没有任何一处说得出为什么——与 `radius` 那条闭集同一个理由。
 *
 * **非有限数尤其要挡在这里**：这个数要乘进界面那条 `calc(var(--hero-focus-x) * 100%)`。
 *
 * **理由改过一次，原先那句是错的。** 这里曾写「一个 `NaN` 让整条 `background-position`
 * 当场作废」——实测两个引擎（Chromium 与 WebKit，也就是 Windows 的 WebView2 与 macOS 的
 * WKWebView）都不是：CSS Values 4 把 `NaN` 定义成一个常量，顶层计算产生 NaN 时**计算值
 * 取零**，于是 `calc(NaN * 100%)` 算出来是 `0%`，声明照常生效。
 *
 * 挡它仍然对，但理由是**「0% 不是作者想要的构图」而不是「整条会炸」**：焦点会无声地
 * 跑到最左上角，而作者填的是别的数。两者现象相近、严重程度差得远，写错了会让下一个人
 * 按错误的优先级处置它。
 *
 * **叠加那三格走同两道闸，一条判定都不新写**：两个浓度与焦点是同一道 0~1，
 * 遮罩颜色交给 {@link colorProblem}（与四个色值、语义色调同一份）。本包吃过
 * 「同一件事两份判定」的亏——必填四色曾经 `check.ts` 与 `store.ts` 各一条正则，
 * 放开透明度那一轮当场变成「界面存得进、模型存不进」，而两条路都不会红。
 *
 * **遮罩颜色不收透明度**（`allowAlpha` 传 `false`）：浓度另有 `maskOpacity` 那一格，
 * 两处都能调同一件事的话，屏幕上那一层到底多实就没有一处说得清了。
 */
export function heroCompositionProblem(value: unknown): string | undefined {
  const entries = entriesOf(value, 'heroComposition');
  if (typeof entries === 'string') {
    return entries;
  }
  for (const [key, raw] of entries) {
    if (!(COMPOSITION_KEYS as readonly string[]).includes(key)) {
      return `heroComposition 里没有 ${key} 这一项，认得的是：${COMPOSITION_KEYS.join(' / ')}。`;
    }
    const problem = compositionEntryProblem(key, raw);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}

/** 一格构图的判定。键已经过了闭集那一关，这里只答「这个值收不收」。 */
function compositionEntryProblem(key: string, raw: unknown): string | undefined {
  if (key === 'safeArea') {
    return (SAFE_AREAS as readonly string[]).includes(raw as string)
      ? undefined
      : `heroComposition.safeArea 只能是 ${SAFE_AREAS.join(' 或 ')}（收到 ${String(raw)}）。`;
  }
  if (key === 'maskColor') {
    return colorProblem('heroComposition.maskColor', raw, false);
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 1) {
    return `heroComposition.${key} 必须是 0 到 1 之间的数（收到 ${String(raw)}）：${UNIT_NOTES[key] ?? ''}`;
  }
  return undefined;
}

/**
 * 色板上可选通道的判定。**必填那四个不在这里**：它们缺一个就不是一份色板，
 * 而这一层答的是「多给的那些收不收」。
 *
 * **闭集，不认识的通道报错而不是安静忽略**：安静忽略的现象是「我明明填了它没生效」，
 * 而主题作者会把值改来改去试到放弃——那正是 `check.ts` 逐项点名要消灭的那种沉默。
 * 拼错一个字母（`accentalt`）与填了一个本仓还没有的通道（`panelAlt`）在这里是同一件事：
 * 两者都会被点名，而不是当作没写。
 */
export function paletteExtrasProblem(value: unknown): string | undefined {
  const entries = entriesOf(value, 'colors');
  if (typeof entries === 'string') {
    return entries;
  }
  const known = [...REQUIRED_CHANNELS, ...OPTIONAL_CHANNELS] as readonly string[];
  for (const [key, raw] of entries) {
    if (!known.includes(key)) {
      return `colors 里没有 ${key} 这一项，认得的是：${known.join(' / ')}。`;
    }
    if ((OPTIONAL_CHANNELS as readonly string[]).includes(key)) {
      const problem = colorProblem(`colors.${key}`, raw, false);
      if (problem !== undefined) {
        return problem;
      }
    }
  }
  return undefined;
}

/**
 * 一整份色板收不收：必填那四个加上可选的那些。
 *
 * **此前这一半是两份**——`check.ts` 一条 `HEX`、`store.ts` 另一条，两条一样时谁也
 * 发现不了。收成一份是放开透明度逼出来的：漏改一处的现象不是报错，是「界面存得进、
 * 模型存不进」，或者反过来，而两条路都不会红。
 *
 * **一次只报第一个坏的**（与下面 `themeExtrasProblem` 同一条理由）：一口气报四条，
 * 模型多半只改第一条然后重试，剩下三条在下一轮原样回来，而它分不清「改了没生效」
 * 与「还有别的没改」。
 */
export function paletteProblem(value: unknown): string | undefined {
  const row = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  for (const channel of REQUIRED_CHANNELS) {
    const raw = row[channel];
    if (typeof raw !== 'string' || raw.trim() === '') {
      return `colors.${channel} 缺失：四个通道（${REQUIRED_CHANNELS.join(' / ')}）都要给。`;
    }
    const problem = colorProblem(
      `colors.${channel}`,
      raw.trim(),
      (ALPHA_CHANNELS as readonly string[]).includes(channel),
    );
    if (problem !== undefined) {
      return problem;
    }
  }
  return paletteExtrasProblem(value);
}

/** 把一整份色板挑干净并归一（已经过了 {@link paletteProblem}）。 */
export function pickPalette(value: unknown): Palette {
  const row = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    accent: normalizeColor(String(row.accent).trim()),
    secondary: normalizeColor(String(row.secondary).trim()),
    surface: normalizeColor(String(row.surface).trim()),
    text: normalizeColor(String(row.text).trim()),
    ...pickPaletteExtras(row),
  };
}

/**
 * 把可选通道从一份色板里挑干净（已经过了 `paletteExtrasProblem`）。
 *
 * **写法归一**，与必填那四个的处置逐字相同：同一个色值两种写法在盘上要是同一份，
 * 否则「这套主题变了没有」这个判断会在大小写或语法上翻车。
 */
export function pickPaletteExtras(value: unknown): PaletteExtras {
  const row = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const key of OPTIONAL_CHANNELS) {
    const raw = row[key];
    if (typeof raw === 'string') {
      out[key] = normalizeColor(raw.trim());
    }
  }
  return out as PaletteExtras;
}

/**
 * 把色调表挑干净并**归一**（已经过了 {@link toneProblem}）。
 *
 * **不能用 `pickTable`**：那一个被 `radius` 与 `heroComposition` 共用，而那两组不是
 * 颜色。归一的理由与 {@link pickPaletteExtras} 逐字相同——同一个色值两种写法在盘上
 * 要是同一份，否则「这套主题变了没有」这个判断会在大小写或语法上翻车。
 *
 * 色调这一格还多守一条**跨层的**，而且它比整洁贵得多：盘上那个值一路原样走到界面的
 * `hexToChannel`，那一层**只认六位、认不出直接抛**，而 `applyThemeTokens` 的调用链上
 * 一个 `try/catch` 都没有。不归一的话，`toneProblem` 收得下的写法（`rgb()` 与满格
 * 透明度的八位）比界面认得的多，而多出来的那些不是「一格颜色不对」，是**存得进、
 * 应用时整棵渲染树炸掉**——那一刻用户手里是一套删不掉也躲不开的白屏主题。
 */
function pickTones(value: unknown): ThemeTones {
  const row = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const key of TONE_KEYS) {
    const raw = row[key];
    if (typeof raw === 'string') {
      /*
       * **只归一，不筛——这里曾经加过一道闸，那是个回归，撤了。**
       *
       * 那道闸是「归一后不是六位就不收」，想让本函数自己兑现「落盘一律六位」。
       * 实测打脸：桌面那条保存 RPC 当时是**先挑后判**的，带透明度的色调在挑的时候就被
       * 丢掉，`writeUserSkin` 再校验时它已经不在输入里，于是 `toneProblem` 那句写得很好
       * 的中文拒绝（「不收透明度……把透明度去掉，写成 #RRGGBB」）**永远不会出现**——
       * 用户看到的是保存成功，盘上少一档色调，没有任何一处说得出为什么。
       *
       * **那条路今天改成先判再挑了**（宿主的 `storedSkinOf` 第一行调
       * `skinDraftProblem`），但这道闸仍然不该加回来：筛与判是两件事，本函数只管归一，
       * 而「这个值收不收」的答案只许有 `toneProblem` 一处。
       *
       * **静默丢比拒绝坏得多**，而这正是本文件自己立过的禁令（见
       * {@link heroCompositionProblem} 的「越界报错而不是夹到边上」）。所以八位原样
       * 交出去，让校验那一层去拒。
       *
       * 于是「落盘一律六位」是一条**依赖调用顺序**的不变量：每条路径都跑了
       * `toneProblem`。写在这里是为了让下一个加调用点的人知道这件事，
       * 而不是假装函数自足。
       */
      out[key] = normalizeColor(raw.trim());
    }
  }
  return out as ThemeTones;
}

function entriesOf(value: unknown, field: string): readonly [string, unknown][] | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `${field} 必须是一个对象。`;
  }
  return Object.entries(value as Record<string, unknown>);
}

/**
 * 四组一起过一遍。**一次只报第一个坏的**（与 `check.ts` 里四个色值那一处同一条理由）：
 * 一口气报四条，模型多半只改第一条然后重试，剩下三条在下一轮原样回来，
 * 而它分不清「改了没生效」与「还有别的没改」。
 */
export function themeExtrasProblem(input: unknown): string | undefined {
  const row = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const fonts = row.fonts;
  if (fonts !== undefined) {
    const problem = fontsProblem(fonts);
    if (problem !== undefined) {
      return problem;
    }
  }
  if (row.typeScale !== undefined) {
    const problem = typeScaleProblem(row.typeScale);
    if (problem !== undefined) {
      return problem;
    }
  }
  if (row.radius !== undefined) {
    const problem = radiusProblem(row.radius);
    if (problem !== undefined) {
      return problem;
    }
  }
  if (row.tones !== undefined) {
    const problem = toneProblem(row.tones);
    if (problem !== undefined) {
      return problem;
    }
  }
  if (row.aliases !== undefined) {
    const problem = aliasesProblem(row.aliases);
    if (problem !== undefined) {
      return problem;
    }
  }
  return row.heroComposition === undefined
    ? undefined
    : heroCompositionProblem(row.heroComposition);
}

function aliasesProblem(value: unknown): string | undefined {
  const entries = entriesOf(value, 'aliases');
  if (typeof entries === 'string') {
    return entries;
  }
  const aliases = value as Record<string, unknown>;
  for (const [key, pair] of entries) {
    if (!ALIAS_KEYS.includes(key as AliasKey)) {
      return `aliases 不允许覆盖 ${key}。`;
    }
    if (typeof pair !== 'object' || pair === null || Array.isArray(pair)) {
      return `aliases.${key} 必须同时提供 light 与 dark。`;
    }
    const modes = pair as Record<string, unknown>;
    for (const mode of ['light', 'dark']) {
      const problem = colorProblem(`aliases.${key}.${mode}`, modes[mode], false);
      if (problem !== undefined) {
        return problem;
      }
    }
    if (Object.keys(modes).some((mode) => mode !== 'light' && mode !== 'dark')) {
      return `aliases.${key} 只能包含 light 与 dark。`;
    }
  }
  return aliasContrastProblem(aliases);
}

function aliasContrastProblem(aliases: Record<string, unknown>): string | undefined {
  type Pair = Record<'light' | 'dark', string>;
  const contrastKeys = ['background', 'foreground', 'card', 'muted', 'subtle'] as const;
  if (contrastKeys.every((key) => aliases[key] === undefined)) {
    return undefined;
  }
  if (contrastKeys.some((key) => aliases[key] === undefined)) {
    return 'aliases 中背景、卡片、弱底、主文字和辅助文字需要成组提供。';
  }
  const palette = aliases as Record<(typeof contrastKeys)[number], Pair>;
  for (const mode of ['light', 'dark'] as const) {
    for (const surface of ['background', 'card', 'muted'] as const) {
      if (contrastRatio(palette.foreground[mode], palette[surface][mode]) < 7) {
        return `aliases.${mode} 主文字与${surface}对比度不足 7:1。`;
      }
      if (contrastRatio(palette.subtle[mode], palette[surface][mode]) < 4.5) {
        return `aliases.${mode} 辅助文字与${surface}对比度不足 4.5:1。`;
      }
    }
  }
  return undefined;
}

function fontsProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'fonts 必须是一个对象，形如 { sans, mono }。';
  }
  const row = value as Record<string, unknown>;
  for (const key of Object.keys(row)) {
    if (key !== 'sans' && key !== 'mono') {
      return `fonts 里没有 ${key} 这一项，认得的是：sans / mono。`;
    }
  }
  const sans = row.sans === undefined ? undefined : fontStackProblem('fonts.sans', row.sans);
  return sans ?? (row.mono === undefined ? undefined : fontStackProblem('fonts.mono', row.mono));
}

/**
 * 把四组从任意输入里**挑干净**（已经过了 `themeExtrasProblem`）。
 *
 * 缺省一律**不出现这个键**而不是给一个 `undefined`：这份对象要 `JSON.stringify` 落盘，
 * 一个 `"typeScale": null` 会让下一次读出来的清单与写进去的那份形状不同，
 * 而「盘上那份到底有没有这一项」正是界面用来判断「主题给了还是没给」的东西。
 */
export function pickThemeExtras(input: unknown): ThemeExtras {
  const row = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const fonts = pickFonts(row.fonts);
  return {
    ...(fonts === undefined ? {} : { fonts }),
    ...(typeof row.typeScale === 'number' ? { typeScale: row.typeScale } : {}),
    ...(row.radius === undefined ? {} : { radius: pickTable(row.radius, RADIUS_KEYS) }),
    ...(row.tones === undefined ? {} : { tones: pickTones(row.tones) }),
    ...(row.aliases === undefined ? {} : { aliases: pickAliases(row.aliases) }),
    ...(row.heroComposition === undefined
      ? {}
      : { heroComposition: pickComposition(row.heroComposition) }),
  };
}

function pickAliases(value: unknown): ThemeAliases {
  const row = value as Record<string, Record<'light' | 'dark', string>>;
  const out: ThemeAliases = {};
  for (const key of ALIAS_KEYS) {
    const pair = row[key];
    if (pair !== undefined) {
      out[key] = { light: normalizeColor(pair.light), dark: normalizeColor(pair.dark) };
    }
  }
  return out;
}

function pickFonts(value: unknown): ThemeFonts | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const fonts: ThemeFonts = {
    ...(typeof row.sans === 'string' ? { sans: row.sans } : {}),
    ...(typeof row.mono === 'string' ? { mono: row.mono } : {}),
  };
  return Object.keys(fonts).length === 0 ? undefined : fonts;
}

/**
 * 把构图挑干净并**把遮罩颜色归一**（已经过了 {@link heroCompositionProblem}）。
 *
 * **不能直接用 `pickTable`**：那一个原样搬值，而 `maskColor` 与语义色调同一条——
 * 盘上那个值一路原样走到界面的 `hexToChannel`，那一层**只认六位**。不归一的话，
 * `colorProblem` 收得下的写法（`rgb()`、大小写混写）比界面认得的多，而多出来的那些
 * 在界面上是**静默落回缺省**：用户填了一个颜色、屏幕上是另一个，没有任何一处说得出
 * 为什么。归一之后 `colorProblem` 的「不收透明度」那一关保证它一定是六位。
 *
 * 焦点与安全区仍旧原样搬——它们不是颜色。
 */
function pickComposition(value: unknown): HeroComposition {
  const picked = pickTable(value, COMPOSITION_KEYS) as Record<string, unknown>;
  const mask = picked.maskColor;
  return (
    typeof mask === 'string' ? { ...picked, maskColor: normalizeColor(mask.trim()) } : picked
  ) as HeroComposition;
}

function pickTable<K extends string>(
  value: unknown,
  keys: readonly K[],
): Partial<Record<K, never>> {
  const row = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (row[key] !== undefined) {
      out[key] = row[key];
    }
  }
  return out as Partial<Record<K, never>>;
}
