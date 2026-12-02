import type { ColorScheme } from './theme.js';
export type Rgb = readonly [number, number, number];
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
}
/** 与公共表面相同的合成顺序；同时保护卡片、控件和选中行上的正文。 */
export function wallpaperTextContrast(scheme: ColorScheme, visibility: number, rgb?: Rgb): number {
  const dark = scheme === 'dark';
  const source = rgb ?? (dark ? [1, 1, 1] : [0, 0, 0]);
  const veil = dark ? 0 : 1;
  const background = source.map((v) => (v * visibility) / 100 + veil * (1 - visibility / 100));
  const ink = luminance(dark ? [0.96, 0.96, 0.96] : [0.08, 0.08, 0.08]);
  const surfaces = dark
    ? [
        [0, 0.04],
        [0, 0.08],
        [1, 0.06],
        [1, 0.1],
      ]
    : [
        [1, 0.04],
        [1, 0.08],
        [0, 0.04],
        [0, 0.08],
      ];
  return Math.min(
    ...surfaces.map(([tint, alpha]) => {
      const bg = luminance(
        background.map((v) => v * (1 - alpha!) + tint! * alpha!) as unknown as Rgb,
      );
      return (Math.max(bg, ink) + 0.05) / (Math.min(bg, ink) + 0.05);
    }),
  );
}
/** 未知图片按最差明暗端点回退；已知平均值时返回最大的合格整数百分比。 */
export function wallpaperVisibilityLimit(scheme: ColorScheme, rgb?: Rgb): number {
  for (let value = 100; value >= 0; value -= 1) {
    if (wallpaperTextContrast(scheme, value, rgb) >= 4.5) {
      return value;
    }
  }
  return 0;
}
