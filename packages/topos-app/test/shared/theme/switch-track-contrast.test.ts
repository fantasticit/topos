import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { surfaceOf } from '@/shared/theme/theme.js';

import { MIN_NONTEXT_CONTRAST, MIN_TEXT_CONTRAST, contrastOf } from './contrast-support.js';

describe('开关选中态可辨', () => {
  it('亮色开关沿用交互主色', () => {
    expect(antdTheme('light').components?.Switch?.colorPrimary).toBe(surfaceOf('light').brand);
  });

  it('亮暗两档的常态与悬停轨道都能与手柄和所在表面区分', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const surface = surfaceOf(scheme);
      const configured = antdTheme(scheme);
      const backgrounds = scheme === 'dark' ? [surface.card, surface.muted] : [surface.card];

      const tracks = [
        configured.components?.Switch?.colorPrimary,
        configured.components?.Switch?.colorPrimaryHover,
      ];
      for (const track of tracks) {
        expect(track, `${scheme} 开关主色未指定`).toBeTypeOf('string');
        expect(contrastOf(track as string, 'hsl(0 0% 100%)')).toBeGreaterThanOrEqual(
          MIN_TEXT_CONTRAST,
        );
        for (const background of backgrounds) {
          expect(contrastOf(track as string, background)).toBeGreaterThanOrEqual(
            MIN_NONTEXT_CONTRAST,
          );
        }
      }
      expect(configured.token?.colorPrimary).toBe(surface.brand);
    }
  });
});
