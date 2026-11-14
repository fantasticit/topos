import { theme } from 'antd';
import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { hexToChannel } from '@/shared/theme/skin.js';
import { THEME_ROLES, surfaceOf, type ColorScheme } from '@/shared/theme/theme.js';

import { MIN_TEXT_CONTRAST, contrastOf } from './contrast-support.js';

const SCHEMES = ['light', 'dark'] as const satisfies readonly ColorScheme[];

describe('内置主题控件主色', () => {
  it('亮暗默认主题的品牌交互色与前景墨色一致', () => {
    expect(THEME_ROLES).toContain('brand');
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      expect(surface.brand).toBe(surface.foreground);
    }
  });

  it('主按钮、开关、滑块和全局交互色使用同一套墨色', () => {
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      expect(antdTheme(scheme).token?.colorPrimary).toBe(surface.brand);
      expect(antdTheme(scheme).components?.Button?.colorPrimary).toBe(surface.foreground);
      expect(antdTheme(scheme).components?.Switch?.colorPrimary).toBe(surface.foreground);
      expect(antdTheme(scheme).components?.Slider?.trackBg).toBe(surface.brand);
      expect(antdTheme(scheme).components?.Slider?.handleColor).toBe(surface.brand);
    }
  });

  it('作为正文链接时，主色在卡片和窗口底上均可读', () => {
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      const configured = antdTheme(scheme);
      expect(configured.token?.colorLink).toBe(surface.brand);
      const token = theme.getDesignToken(configured);
      for (const [state, resolved] of [
        ['常态', token.colorLink],
        ['悬停', token.colorLinkHover],
        ['按下', token.colorLinkActive],
      ] as const) {
        const link = resolved.startsWith('#') ? hexToChannel(resolved) : resolved;
        expect(
          contrastOf(link, surface.card),
          `${scheme} ${state}: ${resolved}`,
        ).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        expect(contrastOf(link, surface.background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
  });
});
