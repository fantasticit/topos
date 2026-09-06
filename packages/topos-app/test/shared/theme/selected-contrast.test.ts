/**
 * **选中态必须读得出来。**
 *
 * 用户实测：资料库那个类型下拉里，选中的那一项是**深灰底 + 黑字**，几乎看不见。
 *
 * 根因不在 Select，在 `colorPrimary`：主色接的是品牌色（`#1f1f1f` 灰阶，那条裁决是
 * 对的——否则界面上会同时存在两种主色），而 antd 按主色派生出整套色阶，
 * `controlItemBgActive`（选中项的底）取的是其中一档 → 从近黑派生出来的仍是**深灰**。
 * 正常品牌色（比如蓝）派生出来的是很浅的一层，所以这条只在灰阶主色下暴露。
 *
 * 它不是一个组件的事：凡是拿 `controlItemBgActive` / `colorPrimaryBg` 做弱底的组件
 * （Select、Menu、Cascader、Tree、DatePicker）都会同时中招。因此判据落在**全局 token**
 * 上，且用**对比度**说话——比较两个色值是否"相等"挡不住这个 bug，深灰与黑本来就不相等。
 */
import { theme } from 'antd';
import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { ColorScheme } from '@/shared/theme/theme.js';

/** 解析 `#rgb` / `#rrggbb` / `hsl(h s% l%)` / `rgba(...)`，返回 0–255 三通道。 */
function channelsOf(value: string): readonly [number, number, number] {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex !== null) {
    const raw = hex[1] as string;
    const full = raw.length === 3 ? [...raw].map((one) => `${one}${one}`).join('') : raw;
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as unknown as [
      number,
      number,
      number,
    ];
  }
  const hsl = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/i.exec(value.trim());
  if (hsl !== null) {
    return hslChannels(Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100);
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value.trim());
  if (rgb !== null) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  throw new Error(`解析不了的颜色：${value}`);
}

function hslChannels(h: number, s: number, l: number): readonly [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(h / 60) % 6;
  const table: readonly (readonly [number, number, number])[] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const picked = table[sector] ?? table[0];
  return (picked as readonly number[]).map((one) => Math.round((one + m) * 255)) as unknown as [
    number,
    number,
    number,
  ];
}

function luminance(color: string): number {
  const linear = channelsOf(color).map((one) => {
    const channel = one / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrast(front: string, back: string): number {
  const a = luminance(front);
  const b = luminance(back);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const SCHEMES: readonly ColorScheme[] = ['light', 'dark'];

describe('选中态的对比度', () => {
  it.each(SCHEMES)('%s：选中项的底与正文色拉得开', (scheme) => {
    const token = theme.getDesignToken(antdTheme(scheme));

    // 4.5 是正文的门槛：选中项里就是一行正文，不是图形。
    expect(contrast(token.colorText, token.controlItemBgActive)).toBeGreaterThanOrEqual(4.5);
  });

  /*
   * **鼠标停在选中项上时走的是另一个 token。**
   *
   * antd 6 的下拉里，"选中"用 `--ant-select-option-selected-bg`，而"选中 + 悬停"用
   * `--ant-control-item-bg-active-hover`。用户截图里那格深灰配黑字，正是后者——只补前者
   * 会让这个 bug 在鼠标移上去的那一刻原样复现。
   */
  it.each(SCHEMES)('%s：选中项被鼠标停住时也读得出来', (scheme) => {
    const token = theme.getDesignToken(antdTheme(scheme));

    expect(contrast(token.colorText, token.controlItemBgActiveHover)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SCHEMES)('%s：主色弱底也拉得开——它是同一套派生的另一档', (scheme) => {
    const token = theme.getDesignToken(antdTheme(scheme));

    expect(contrast(token.colorText, token.colorPrimaryBg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SCHEMES)('%s：弱底本身要贴着背景，不是一块跳出来的深色', (scheme) => {
    const token = theme.getDesignToken(antdTheme(scheme));

    // 与卡片底的对比压在 1.6 以内：它是"这一项被选中了"的暗示，不是另一个层。
    expect(contrast(token.controlItemBgActive, token.colorBgElevated)).toBeLessThan(1.6);
  });
});
