/**
 * 对比度判定，**测试侧只有这一份**。
 *
 * 抽出来的原因：`primary-button-contrast.test.ts` 里原本私有一份，而
 * `liquid-glass-contract.test.ts` 要守的是同一条线（WCAG AA 正文 4.5:1）。
 * 各写一遍的后果本仓吃过——同一条判定两处实现，改一处忘一处是迟早的事。
 *
 * 合成（{@link compositeOver}）也放在这里，理由同上：半透明的面算不出对比度，
 * 得先压成实色再比，而"压"这一步的口径必须与判定同源。口径照
 * `@topos/plugin-app-theme` 的 `compositeOver`——**在 sRGB 空间按 alpha 线性混合**，
 * 也就是浏览器缺省的合成方式；`alpha` 等于 1 时这一步是恒等的。
 */

/** WCAG AA 正文档。按钮上的字是正文级，用这一档而不是大字号的 3:1。 */
export const MIN_TEXT_CONTRAST = 4.5;

/**
 * WCAG 2.1 SC 1.4.11 非文本内容那一档。
 *
 * 用在**不承载文字、但必须被看见**的图形上：状态描边、控件边界、图标本身。
 * 与上面那一档放在同一处，理由同这份文件开头——同一条线两处实现，改一处忘一处。
 */
export const MIN_NONTEXT_CONTRAST = 3;

/** 一个实色的三通道，落在 0~255。**不取整**：中间结果取整会在多层合成里攒出偏差。 */
export type Rgb = readonly [number, number, number];

/** 归一化到 0~1 的三通道；结构同 `Rgb`，量纲不同。 */
export type Channels = readonly [number, number, number];

/**
 * `hsl(H S% L%)` 或裸通道 `H S% L%` → sRGB 三通道。
 *
 * 两种形态都收：antd 那侧给的是 `hsl(...)` 包裹的完整色值，而 CSS 自定义属性里
 * 存的是裸通道（`--bg-mask: 0 0% 100% / 0.46`），拼一次 `hsl()` 再解析属于多此一举。
 * 通道串尾部的 alpha 不在这里读——它属于合成那一步，见 {@link compositeOver}。
 */
export function rgbOf(css: string): Rgb {
  const matched = /(?:hsl\(\s*)?([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(css);
  if (matched === null) {
    throw new Error(`认不出的色值：${css}`);
  }
  const hue = Number(matched[1]);
  const saturation = Number(matched[2]) / 100;
  const lightness = Number(matched[3]) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const base = lightness - chroma / 2;
  const sector = Math.floor(hue / 60) % 6;
  const parts = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ][sector] as readonly number[];
  return [
    ((parts[0] ?? 0) + base) * 255,
    ((parts[1] ?? 0) + base) * 255,
    ((parts[2] ?? 0) + base) * 255,
  ];
}

/** 色值转成 0~1 三通道，供透明文字在多种底色上的合成测试使用。 */
export function channelsOf(css: string): Channels {
  const rgb = rgbOf(css);
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

/** 相对亮度（WCAG 定义）。 */
export function luminanceOfRgb(rgb: Rgb): number {
  const linear = rgb.map((byte) => {
    const value = byte / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

/** 已归一化三通道的相对亮度。 */
export function luminanceOfChannels(rgb: Channels): number {
  const linear = rgb.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

/** `hsl(H S% L%)` 或裸通道 `H S% L%` → 相对亮度（WCAG 定义）。 */
export function luminanceOf(css: string): number {
  return luminanceOfRgb(rgbOf(css));
}

/** 两个实色的对比度。与顺序无关——谁深谁浅由公式自己分辨。 */
export function contrastOfRgb(one: Rgb, other: Rgb): number {
  const first = luminanceOfRgb(one);
  const second = luminanceOfRgb(other);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** 两组归一化通道的对比度。 */
export function contrastOfChannels(one: Channels, other: Channels): number {
  const first = luminanceOfChannels(one);
  const second = luminanceOfChannels(other);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** 两个色值的对比度。与顺序无关——谁深谁浅由公式自己分辨。 */
export function contrastOf(one: string, other: string): number {
  return contrastOfRgb(rgbOf(one), rgbOf(other));
}

/**
 * 把前景按 `alpha` 压到底色上，得到它在屏幕上实际呈现的那个实色。
 *
 * `alpha` 为 1 时逐位等于前景，为 0 时逐位等于底色——多层叠加时反复调用它即可，
 * 每一层各自带着自己的不透明度。
 */
export function compositeOver(front: Rgb, alpha: number, back: Rgb): Rgb {
  const blend = (index: 0 | 1 | 2): number => front[index] * alpha + back[index] * (1 - alpha);
  return [blend(0), blend(1), blend(2)];
}
