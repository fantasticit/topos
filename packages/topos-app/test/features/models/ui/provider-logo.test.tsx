import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProviderLogo } from '@/features/models/ui/ProviderLogo.js';
import { presetProviders } from '@/features/models/model/model-providers.js';

afterEach(cleanup);
/** 声明了图标资产的预设（`logo: null` 明确表示没有许可图标）。 */
const withAsset = presetProviders().filter((one) => one.logo !== null);
const assetOf = (one: { id: string; logo?: string | null }) => one.logo ?? one.id;

it.each(withAsset)('内置供应商 $id 渲染对应许可资产的矢量路径', (one) => {
  const { id } = one;
  const asset = readFileSync(`src/assets/providers/${assetOf(one)}.svg`, 'utf8');
  const expected = new DOMParser()
    .parseFromString(asset, 'image/svg+xml')
    .querySelector('path')
    ?.getAttribute('d');
  const view = render(<ProviderLogo id={id} size={16} />);
  expect(view.container.querySelector('svg path')?.getAttribute('d')).toBe(expected);
  expect(view.container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
});
it('没有许可图标的预设显示名称首字，不借用别家资产', () => {
  for (const one of presetProviders().filter((candidate) => candidate.logo === null)) {
    const view = render(<ProviderLogo id={one.id} name={one.name} />);
    expect(view.container.querySelector('svg')).toBeNull();
    expect(view.container.querySelector('[data-provider-initial]')).not.toBeNull();
    view.unmount();
  }
});

it('未知供应商使用显示名首字母占位，不解释任意字符串为 SVG', () => {
  const view = render(<ProviderLogo id="unregistered" name="Acme" />);
  expect(view.container.querySelector('svg')).toBeNull();
  expect(
    view.container.querySelector('[data-provider-initial]')?.getAttribute('data-provider-initial'),
  ).toBe('A');
});

it('许可资产只包含本地矢量路径，不能引入脚本或外部资源', () => {
  for (const one of withAsset) {
    const document = new DOMParser().parseFromString(
      readFileSync(`src/assets/providers/${assetOf(one)}.svg`, 'utf8'),
      'image/svg+xml',
    );
    expect(document.querySelector('script, foreignObject, image, use')).toBeNull();
    expect(
      [...document.querySelectorAll('*')]
        .flatMap((node) => [...node.attributes])
        .filter((attribute) => attribute.name.startsWith('on') || attribute.name.endsWith('href')),
    ).toHaveLength(0);
  }
});
