import { describe, expect, it, vi } from 'vitest';

import { brandIconMapOf, pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { catalogBrandIconsOf } from '@/features/capabilities/data/plugin-catalog-brand-icons.js';

const IMAGE = 'data:image/svg+xml;base64,PHN2Zy8+';

describe('目录里的品牌图标', () => {
  it('宽进：缺标识、外链与非图像的整条丢，暗色档不合法时只丢暗色档', () => {
    expect(
      catalogBrandIconsOf([
        { id: 'alpha', src: IMAGE, darkSrc: IMAGE },
        { id: 'beta', src: IMAGE, darkSrc: 'https://example.invalid/a.png' },
        { id: '', src: IMAGE },
        { id: 'gamma', src: 'https://example.invalid/a.png' },
        'x',
      ]),
    ).toEqual([
      { id: 'alpha', src: IMAGE, darkSrc: IMAGE },
      { id: 'beta', src: IMAGE },
    ]);
    expect(catalogBrandIconsOf(undefined)).toEqual([]);
  });

  it('多份插件的声明合成一张表，同一种子先到先得', () => {
    const other = 'data:image/png;base64,AAAA';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const map = brandIconMapOf([
        { id: 'plugin-a', brandIcons: [{ id: 'alpha', src: IMAGE }] },
        {
          id: 'plugin-b',
          brandIcons: [
            { id: 'alpha', src: other },
            { id: 'beta', src: other },
          ],
        },
        {},
      ]);

      expect(map.get('alpha')?.src).toBe(IMAGE);
      expect(map.get('beta')?.src).toBe(other);
      // 撞种子留下一条可诊断的 warn：先到的、后到的插件标识与种子都在。
      expect(warn).toHaveBeenCalledTimes(1);
      const text = String(warn.mock.calls[0]?.[0]);
      expect(text).toContain('plugin-a');
      expect(text).toContain('plugin-b');
      expect(text).toContain('alpha');
    } finally {
      warn.mockRestore();
    }
  });

  it('没有撞种子时不输出 warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      brandIconMapOf([
        { id: 'plugin-a', brandIcons: [{ id: 'alpha', src: IMAGE }] },
        { id: 'plugin-b', brandIcons: [{ id: 'beta', src: IMAGE }] },
      ]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('宿主发来的目录行带着声明；老宿主不发即没有', () => {
    const row = {
      id: 'p',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: 't', description: 'd', icon: null },
      surfaces: [],
    };
    const [withIcons, without] = pluginCatalogRowsOf([
      { ...row, brandIcons: [{ id: 'alpha', src: IMAGE }] },
      { ...row, id: 'q' },
    ]);

    expect(withIcons?.brandIcons).toEqual([{ id: 'alpha', src: IMAGE }]);
    expect(without?.brandIcons).toEqual([]);
  });
});
