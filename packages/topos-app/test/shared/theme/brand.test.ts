import { theme } from 'antd';
import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { hexToChannel } from '@/shared/theme/skin.js';
import { SWITCH_BLUE, THEME_ROLES, surfaceOf, type ColorScheme } from '@/shared/theme/theme.js';

import { MIN_TEXT_CONTRAST, contrastOf } from './contrast-support.js';

const SCHEMES = ['light', 'dark'] as const satisfies readonly ColorScheme[];

describe('内置主题控件主色', () => {
  it('两套配色都有独立于前景色的 brand 角色', () => {
    expect(THEME_ROLES).toContain('brand');
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      expect(surface.brand).not.toBe(surface.foreground);
    }
  });

  it('antd 主色和主按钮读取同一 brand 角色', () => {
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      expect(antdTheme(scheme).token?.colorPrimary).toBe(surface.brand);
      expect(antdTheme(scheme).components?.Button?.colorPrimary).toBe(surface.brand);
      expect(antdTheme(scheme).components?.Slider?.trackBg).toBe(surface.brand);
      expect(antdTheme(scheme).components?.Slider?.handleColor).toBe(surface.brand);
      expect(antdTheme(scheme).components?.Tabs?.inkBarColor).toBeUndefined();
      expect(antdTheme(scheme).components?.Switch?.colorPrimary).toBe(SWITCH_BLUE);
      expect(antdTheme(scheme).components?.Switch?.colorPrimaryHover).toBe(SWITCH_BLUE);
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
