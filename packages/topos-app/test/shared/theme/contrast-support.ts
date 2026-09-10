/**
 * 对比度判定，**测试侧只有这一份**。
 *
 * 抽出来的原因：`primary-button-contrast.test.ts` 里原本私有一份，而
 * `liquid-glass-contract.test.ts` 要守的是同一条线（WCAG AA 正文 4.5:1）。
 * 各写一遍的后果本仓吃过——同一条判定两处实现，改一处忘一处是迟早的事。
 */

/** WCAG AA 正文档。按钮上的字是正文级，用这一档而不是大字号的 3:1。 */
export const MIN_TEXT_CONTRAST = 4.5;

/**
 * `hsl(H S% L%)` 或裸通道 `H S% L%` → 相对亮度（WCAG 定义）。
 *
 * 两种形态都收：antd 那侧给的是 `hsl(...)` 包裹的完整色值，而 CSS 自定义属性里
 * 存的是裸通道（`--glass-accent: 258 60% 58%`），拼一次 `hsl()` 再解析属于多此一举。
 */
export function luminanceOf(css: string): number {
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
  const rgb = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ][sector] as readonly number[];
  const linear = rgb.map((part) => {
    const value = part + base;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

/** 两个色值的对比度。与顺序无关——谁深谁浅由公式自己分辨。 */
export function contrastOf(one: string, other: string): number {
  const first = luminanceOf(one);
  const second = luminanceOf(other);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
