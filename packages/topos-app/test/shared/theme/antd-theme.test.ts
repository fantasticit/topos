import { describe, expect, it } from 'vitest';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { surfaceFromSkin } from '@/shared/theme/skin.js';
import { surfaceOf, type ColorScheme } from '@/shared/theme/theme.js';

const pictured = {
  accent: '#E0B458',
  secondary: '#7A86D8',
  surface: '#171A2E',
  text: '#F0E6C8',
};

describe('antd 主题', () => {
  it('有壁纸时布局面透明，让根上的图露出来', () => {
    const covered = antdTheme('dark').components?.Layout;
    const surface = surfaceOf('dark');
    expect([covered?.siderBg, covered?.bodyBg]).toEqual([surface.background, surface.card]);
    const open = antdTheme('dark', 15, true).components?.Layout;
    expect([open?.siderBg, open?.bodyBg]).toEqual(['transparent', 'transparent']);
  });

  it('皮肤四色种进算法种子和浮层实底，且与默认灰不同', () => {
    const surface = surfaceFromSkin(pictured, 'dark');
    const native = surfaceOf('dark');
    const themed = antdTheme('dark', 15, true, surface);
    expect([
      themed.token?.colorBgBase,
      themed.token?.colorTextBase,
      themed.token?.colorPrimary,
      themed.token?.colorBgElevated,
    ]).toEqual([surface.card, surface.foreground, surface.brand, surface.card]);
    expect(themed.token?.colorBgBase).not.toBe(native.card);
    expect(themed.token?.colorPrimary).not.toBe(native.brand);
    expect(themed.token?.colorBgLayout).toBe('transparent');
    expect(antdTheme('light').token?.colorBgBase).toBe(surfaceOf('light').card);
  });

  it('自定义皮肤保留主按钮强调色，开关跟随主题的中性色', () => {
    const surface = surfaceFromSkin(pictured, 'dark');
    const themed = antdTheme('dark', 15, false, surface).components?.Switch;
    const native = antdTheme('dark').components?.Switch;
    expect(themed?.colorPrimary).toBe(native?.colorPrimary);
    expect(themed?.colorPrimaryHover).toBe(native?.colorPrimaryHover);
    expect(themed?.colorPrimary).not.toBe(surface.brand);
    expect(antdTheme('dark', 15, false, surface).components?.Button?.colorPrimary).toBe(
      surface.brand,
    );
    expect(antdTheme('dark', 15, false, surface).token?.colorPrimary).toBe(surface.brand);
    expect(antdTheme('dark', 15, false, surface).components?.Slider?.trackBg).toBe(surface.brand);
  });

  /*
   * 选中底从 `background` 换成了**弱底那一档**（`surface.fill`）。
   *
   * 换的理由是实测：`background` 是"页面底"，摆在浮层（`card` 底）上时它要么与浮层
   * 同色、要么跳出来一块——而真正把选中项弄成深灰配黑字的是另一条（组件库按灰阶主色
   * 派生 `controlItemBgActive`）。两处一起改，判据见 `selected-contrast.test.ts`。
   */
  it('Select 选中项走弱底，焦点边不是 accent 反相', () => {
    for (const scheme of ['light', 'dark'] as const satisfies readonly ColorScheme[]) {
      const surface = surfaceOf(scheme);
      const select = antdTheme(scheme).components?.Select;
      expect(select?.optionSelectedBg).toBe(surface.fill);
      expect(select?.optionSelectedColor).toBe(surface.foreground);
      expect(select?.optionActiveBg).toBe(surface.fillHover);
      expect(select?.optionSelectedBg).not.toBe(surface.muted);
      expect(select?.activeBorderColor).toBe(surface.border);
      expect(select?.hoverBorderColor).toBe(surface.border);
      expect(select?.activeOutlineColor).toBe('transparent');
    }
  });
});
