import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/antd-theme.js';
import { surfaceOf, type ColorScheme } from '@/theme.js';

describe('antd 主题', () => {
  it('Select 选中项走 muted 面，焦点边不是 accent 反相', () => {
    for (const scheme of ['light', 'dark'] as const satisfies readonly ColorScheme[]) {
      const surface = surfaceOf(scheme);
      const select = antdTheme(scheme).components?.Select;
      expect(select?.optionSelectedBg).toBe(surface.muted);
      expect(select?.optionSelectedColor).toBe(surface.foreground);
      expect(select?.optionActiveBg).toBe(surface.muted);
      expect(select?.activeBorderColor).toBe(surface.border);
      expect(select?.hoverBorderColor).toBe(surface.border);
      expect(select?.activeOutlineColor).toBe('transparent');
    }
  });
});
