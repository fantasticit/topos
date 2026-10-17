/**
 * **插件目录里声明的品牌图标要真的接到渲染这一头。**
 *
 * `AppProviders` 把目录行里的 `brandIcons` 合成一张表交给 `BrandIconProvider`；缺了这一接线，
 * 每一处 `BrandIcon` 都只会画占位，而单测各自的夹具都看不出来。
 */
import { cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { AppProviders } from '@/app/composition/AppProviders.js';
import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { BrandIcon } from '@topos/ui/shared/ui/BrandIcon.js';

afterEach(cleanup);

const IMAGE = 'data:image/svg+xml;base64,PHN2Zy8+';
const ROW = {
  id: 'p',
  version: '1',
  digest: 'd',
  source: 'bundled',
  state: 'active',
  capability: { title: 't', description: 'd', icon: null },
  surfaces: [],
  brandIcons: [{ id: 'alpha', src: IMAGE }],
};

function renderRoot(pluginCatalog: ReturnType<typeof pluginCatalogRowsOf> | undefined) {
  const { result } = renderHook(() => useWorkspaceAppearance(initialState()));
  return render(
    <AppProviders
      scheme="light"
      typeSize={14}
      wallpaper={false}
      surface={result.current.surface}
      bridge={undefined}
      workspaceService={undefined}
      avatars={new Map<string, never>()}
      pluginCatalog={pluginCatalog}
    >
      <BrandIcon seed="alpha" fallback={<span data-fallback="true" />} />
    </AppProviders>,
  );
}

it('目录里声明的图标经根组件交到通用渲染', () => {
  const { container } = renderRoot(pluginCatalogRowsOf([ROW]));

  expect(container.querySelector('[data-brand-icon]')?.getAttribute('src')).toBe(IMAGE);
});

it('目录里没有声明时画占位', () => {
  const { container } = renderRoot(pluginCatalogRowsOf([{ ...ROW, brandIcons: [] }]));

  expect(container.querySelector('[data-brand-icon]')).toBeNull();
  expect(container.querySelector('[data-fallback]')).not.toBeNull();
});
