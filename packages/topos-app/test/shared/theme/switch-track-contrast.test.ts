import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { surfaceOf } from '@/shared/theme/theme.js';

import { MIN_NONTEXT_CONTRAST, contrastOf } from './contrast-support.js';

describe('开关选中态可辨', () => {
  it('亮暗两档的常态与悬停轨道都能与手柄和所在表面区分', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const surface = surfaceOf(scheme);
      const switchTheme = antdTheme(scheme).components?.Switch;
      const backgrounds = scheme === 'dark' ? [surface.card, surface.muted] : [surface.card];

      for (const track of [switchTheme?.colorPrimary, switchTheme?.colorPrimaryHover]) {
        expect(track, `${scheme} 开关轨道未指定`).toBeTypeOf('string');
        expect(contrastOf(track as string, 'hsl(0 0% 100%)')).toBeGreaterThanOrEqual(
          MIN_NONTEXT_CONTRAST,
        );
        for (const background of backgrounds) {
          expect(contrastOf(track as string, background)).toBeGreaterThanOrEqual(
            MIN_NONTEXT_CONTRAST,
          );
        }
        expect(track).not.toBe(surface.brand);
      }
    }
  });
});
