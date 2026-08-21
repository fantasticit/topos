/**
 * 主题清单的 **schema**：今天那十个字段，加上本轮补的四组。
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
 * **不抬 `schemaVersion`**：四组全是可选的加法，旧清单一个字不改照样读得出来，
 * 而抬版本会让所有已经躺在用户盘上的 `theme.json` 当场变成「未来版本」被拒收。
 * 协议 v1 那条「加东西只准抬次版本」说的是同一件事。
 */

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

export type RadiusKey = (typeof RADIUS_KEYS)[number];
export type ToneKey = (typeof TONE_KEYS)[number];

/** 主题给的两条字体栈。**各自可缺省**：只想换等宽字体的主题不必把正文字体也抄一遍。 */
export interface ThemeFonts {
  readonly sans?: string | undefined;
  readonly mono?: string | undefined;
}

export type ThemeRadius = Partial<Record<RadiusKey, number>>;
export type ThemeTones = Partial<Record<ToneKey, string>>;

/** 本轮补的四组。**全都可选**，一条不给就是今天的行为。 */
export interface ThemeExtras {
  readonly fonts?: ThemeFonts | undefined;
  readonly typeScale?: number | undefined;
  readonly radius?: ThemeRadius | undefined;
  readonly tones?: ThemeTones | undefined;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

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

/** 语义色调表。六位十六进制，档位闭集。 */
export function toneProblem(value: unknown): string | undefined {
  const entries = entriesOf(value, 'tones');
  if (typeof entries === 'string') {
    return entries;
  }
  for (const [key, raw] of entries) {
    if (!(TONE_KEYS as readonly string[]).includes(key)) {
      return `tones 里没有 ${key} 这一档，认得的是：${TONE_KEYS.join(' / ')}。`;
    }
    if (typeof raw !== 'string' || !HEX.test(raw)) {
      return `tones.${key} 不是六位十六进制颜色（收到 ${String(raw)}），要写成 #RRGGBB。`;
    }
  }
  return undefined;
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
  return row.tones === undefined ? undefined : toneProblem(row.tones);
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
    ...(row.tones === undefined ? {} : { tones: pickTable(row.tones, TONE_KEYS) }),
  };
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
