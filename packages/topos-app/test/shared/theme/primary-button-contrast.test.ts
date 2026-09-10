/**
 * **主按钮的字必须和它的底分得开。**
 *
 * 暗色档下「新建任务」是**白底白字**——按钮上什么都看不见（用户截图）。
 *
 * 根因不是配色选错了，是**只设了底、没设字**：`antd-theme.ts` 把 `colorPrimary` 接到
 * `--brand` 上（那是刻意的，界面只该有一个锚点色），而暗色档的 `--brand` 是 `0 0% 96%`
 * ——近白。字那一侧没人管，antd 按"深色主题"的缺省给了浅色，于是白底白字。
 *
 * 判据是**对比度**，不是具体色值：主色是主题的一部分，用户换皮肤时它会变，
 * 而"字要看得见"这条不该跟着变。阈值取 4.5:1（WCAG AA 正文），按钮上的字是正文级。
 *
 * 对比度那两个函数**不在这里实现**：同一条判定 `liquid-glass-contract.test.ts` 也要用，
 * 各写一遍改一处忘一处是迟早的事，所以住在 `contrast-support.ts`。
 */
import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { surfaceFromSkin } from '@/shared/theme/skin.js';
import { surfaceOf, type ColorScheme } from '@/shared/theme/theme.js';

import { MIN_TEXT_CONTRAST, contrastOf } from './contrast-support.js';

/** 主按钮的字色。**必须由我们自己定**——不定的话 antd 按主题深浅猜，而它猜的是底色。 */
function primaryTextOf(scheme: ColorScheme, surface?: ReturnType<typeof surfaceOf>): string {
  const theme = antdTheme(scheme, 15, false, surface);
  const value = theme.components?.Button?.primaryColor ?? theme.token?.colorTextLightSolid;
  expect(value, '主按钮的字色没有被显式指定').toBeTypeOf('string');
  return value as string;
}

describe('主按钮的字看得见', () => {
  for (const scheme of ['light', 'dark'] as const) {
    it(`${scheme} 档下字与底的对比度达到 ${String(MIN_TEXT_CONTRAST)}:1`, () => {
      const surface = surfaceOf(scheme);

      expect(contrastOf(primaryTextOf(scheme), surface.brand)).toBeGreaterThanOrEqual(
        MIN_TEXT_CONTRAST,
      );
    });
  }

  /**
   * 用户自己的皮肤同样要成立：主色由那张图算出来，可能是任意亮度。
   * 这两组刻意挑成一亮一暗——只测一种的话，写死一个白字或黑字都能过。
   */
  for (const [label, colors] of [
    ['浅色皮肤', { accent: '#F2E9D8', secondary: '#C8B8A0', surface: '#FFFDF7', text: '#2C2418' }],
    ['深色皮肤', { accent: '#1B2A4A', secondary: '#7A86D8', surface: '#0E1220', text: '#F0F2FA' }],
  ] as const) {
    it(`${label}：主按钮的字仍然看得见`, () => {
      const surface = surfaceFromSkin(colors, 'dark');

      expect(contrastOf(primaryTextOf('dark', surface), surface.brand)).toBeGreaterThanOrEqual(
        MIN_TEXT_CONTRAST,
      );
    });
  }
});
