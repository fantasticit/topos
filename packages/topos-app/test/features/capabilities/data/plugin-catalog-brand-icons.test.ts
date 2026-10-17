import { describe, expect, it } from 'vitest';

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
    const map = brandIconMapOf([
      { brandIcons: [{ id: 'alpha', src: IMAGE }] },
      {
        brandIcons: [
          { id: 'alpha', src: other },
          { id: 'beta', src: other },
        ],
      },
      {},
    ]);

    expect(map.get('alpha')?.src).toBe(IMAGE);
    expect(map.get('beta')?.src).toBe(other);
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
