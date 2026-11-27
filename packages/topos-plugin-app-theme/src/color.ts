/**
 * 颜色的**解析、判定、规范化与合成**。本包里所有认颜色的地方都只认这一份。
 *
 * ## 为什么要单独收成一层
 *
 * 必填那四个色值的校验此前是**两份**：`check.ts` 一条 `HEX`、`store.ts` 另一条。
 * 只要两条一样，谁也发现不了；而放开透明度会当场把这个欠账变成 bug——漏改一处的
 * 现象不是报错，是「界面存得进、模型存不进」，或者反过来，而两条路都不会红。
 * 可选通道那半边 可选通道已经收进 `schema.ts` 了，这一层把剩下的必填那半边一起收上来。
 *
 * ## 为什么面板色要收得下透明度
 *
 * 50 份外部主题里 10 份把面板定成半透明，而用半透明面板的恰恰是**有壁纸的那些**：
 * 他们要的是壁纸从面板底下透出来。只收不透明面板色，等于「支持壁纸的方式是让面板
 * 把壁纸盖死」——本仓为壁纸写了 6 MiB 上限与两条实测约束，然后在 schema 层把它最
 * 主要的观感手段掐掉了。
 *
 * **只有面板收得下**（见 {@link ALPHA_CHANNELS}）：别的通道底下没有东西可透。正文
 * 带 alpha 会让对比度那道门槛算的不是屏幕上那个颜色——门槛还在，守的东西没了。
 *
 * ## 落盘只有一种写法
 *
 * 收 `#RRGGBB` / `#RRGGBBAA` / `rgb()` / `rgba()` 四种写法（外部主题库里两类都有），
 * 但**存下来一律是十六进制**：alpha 满格时是六位、否则是八位。两种写法在盘上是同
 * 一份，否则「这套主题变了没有」这个判断会在语法上翻车——与大小写归一同一条理由。
 *
 * 代价如实记着：`rgba(…, 0.45)` 的透明度被**量化到 1/255**（存成 `73`，读回来
 * 0.451）。对一道 4.5:1 的门槛来说这个误差在小数点后三位，而换来的是全仓一种写法。
 */

/**
 * 收得下透明度的通道。**今天只有面板色这一个**。
 *
 * 加第二个之前先回答「它底下是什么」：面板底下是壁纸，所以透出来的是设计；
 * 别的通道底下是面板，透出来的是一层说不清的混色。
 */
export const ALPHA_CHANNELS = ['surface'] as const;

const HEX_SOLID = /^#[0-9A-Fa-f]{6}$/;
const HEX_ALPHA = /^#[0-9A-Fa-f]{8}$/;
const RGB_FUNC = /^rgba?\(\s*([^)]*)\)$/;

type Rgba = readonly [number, number, number, number];

/**
 * 一个色值能不能用。**返回一句话，不抛**——两个调用方都要把它交给别人看（模型或
 * 界面），而抛异常会把「哪一项不对」压成一句 stack trace。
 *
 * `field` 由调用方给（`colors.accent` 一类）：不点名的一句「色值非法」会让模型把
 * 四个色值挨个换一遍再试，每一次都是一轮白跑的请求。
 */
export function colorProblem(
  field: string,
  value: unknown,
  allowAlpha: boolean,
): string | undefined {
  const parsed = typeof value === 'string' ? parse(value.trim()) : undefined;
  if (parsed === undefined) {
    return (
      `${field} 不是能认的颜色（收到 ${String(value)}）：写成 #RRGGBB。` +
      '面板色（colors.surface）还可以带一位透明度，写成 #RRGGBBAA 或 rgba(r, g, b, a)。'
    );
  }
  if (!allowAlpha && parsed[3] < 1) {
    return (
      `${field} 不收透明度（收到 ${String(value)}）：半透明只对面板色（colors.surface）开——` +
      '面板底下是壁纸，别的通道底下没有东西可透，而带透明度的正文会让对比度那道门槛' +
      '算的不是屏幕上那个颜色。把透明度去掉，写成 #RRGGBB。'
    );
  }
  return undefined;
}

/**
 * 规范化成盘上那一种写法。**已经过了 {@link colorProblem}**——这里不再判定，
 * 认不出的输入会抛，因为那说明调用方漏了一道闸。
 */
export function normalizeColor(value: string): string {
  const parsed = parse(value.trim());
  if (parsed === undefined) {
    throw new Error(`invalid color ${value}`);
  }
  const solid = `#${byteHex(parsed[0])}${byteHex(parsed[1])}${byteHex(parsed[2])}`;
  return parsed[3] >= 1 ? solid : `${solid}${byteHex(parsed[3] * 255)}`;
}

/** 拆成 `[r, g, b, a]`，`a` 落在 0~1。**已经过了 {@link colorProblem}**。 */
export function rgbaOf(value: string): Rgba {
  const parsed = parse(value.trim());
  if (parsed === undefined) {
    throw new Error(`invalid color ${value}`);
  }
  return parsed;
}

/**
 * 把前景色合成到兜底色上，得到它在屏幕上实际呈现的那个**实色**。
 *
 * **alpha 等于 1 时这一步是恒等的**——这不是一个近似，是逐字节相等。对比度判据
 * 换成「先合成再比」之后，今天盘上每一份不透明主题的过与不过一个都不会变，
 * 靠的就是这一条。
 */
export function compositeOver(front: string, back: string): string {
  const top = rgbaOf(front);
  const bottom = rgbaOf(back);
  const blend = (index: 0 | 1 | 2): number => top[index] * top[3] + bottom[index] * (1 - top[3]);
  return `#${byteHex(blend(0))}${byteHex(blend(1))}${byteHex(blend(2))}`;
}

/**
 * 两个颜色的对比度（WCAG 2.x 定义）。
 *
 * 与顺序无关——谁深谁浅由公式自己分辨，调用方不必先排序。**透明度不参与**：
 * 一个半透明色算不出对比度，调用方先用 {@link compositeOver} 把它压成实色。
 */
export function contrastRatio(left: string, right: string): number {
  const one = relativeLuminance(left);
  const two = relativeLuminance(right);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

function relativeLuminance(color: string): number {
  const [red, green, blue] = rgbaOf(color);
  return (
    0.2126 * channelLuminance(red) +
    0.7152 * channelLuminance(green) +
    0.0722 * channelLuminance(blue)
  );
}

function channelLuminance(byte: number): number {
  const ratio = byte / 255;
  return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
}

function parse(value: string): Rgba | undefined {
  if (HEX_SOLID.test(value)) {
    const int = Number.parseInt(value.slice(1), 16);
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255, 1];
  }
  if (HEX_ALPHA.test(value)) {
    const int = Number.parseInt(value.slice(1, 7), 16);
    return [
      (int >> 16) & 255,
      (int >> 8) & 255,
      int & 255,
      Number.parseInt(value.slice(7), 16) / 255,
    ];
  }
  return parseFunc(value);
}

function parseFunc(value: string): Rgba | undefined {
  const matched = RGB_FUNC.exec(value);
  if (matched === null) {
    return undefined;
  }
  /* `rgb(1, 2, 3)` 与 `rgb(1 2 3 / 0.5)` 两种分隔都有人写，斜杠与逗号一起当分隔符。 */
  const parts = (matched[1] ?? '')
    .split(/[\s,/]+/)
    .filter((part) => part !== '')
    .map(Number);
  if (parts.length < 3 || parts.length > 4 || parts.some((part) => !Number.isFinite(part))) {
    return undefined;
  }
  const alpha = parts.length === 4 ? (parts[3] as number) : 1;
  if (parts.slice(0, 3).some((part) => part < 0 || part > 255) || alpha < 0 || alpha > 1) {
    return undefined;
  }
  return [
    Math.round(parts[0] as number),
    Math.round(parts[1] as number),
    Math.round(parts[2] as number),
    alpha,
  ];
}

function byteHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}
