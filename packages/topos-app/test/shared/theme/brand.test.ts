/**
 * 主色接在前景上：发送钮是实心黑圆，导航选中是浅灰条。
 * 不再另起一个色相当"品牌锚点"——那是对照实机之后明确丢掉的自由发挥。
 */
import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { THEME_ROLES, surfaceOf, type ColorScheme } from '@/shared/theme/theme.js';

const SCHEMES = ['light', 'dark'] as const satisfies readonly ColorScheme[];

describe('壳色跟实机：主操作是前景，不是另起色相', () => {
  it('两套配色都有 brand 角色，取值等于前景', () => {
    expect(THEME_ROLES).toContain('brand');
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      expect(surface.brand).toBe(surface.foreground);
    }
  });

  it('antd 主色接到前景上，发送圆钮才是实心底', () => {
    for (const scheme of SCHEMES) {
      const surface = surfaceOf(scheme);
      expect(antdTheme(scheme).token?.colorPrimary).toBe(surface.foreground);
      expect(antdTheme(scheme).components?.Button?.colorPrimary).toBe(surface.foreground);
    }
  });
});
