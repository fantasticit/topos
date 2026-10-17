/**
 * 品牌图标由插件声明、平台通用渲染：声明过的种子画它的图，没声明的画调用方给的占位。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { BrandIcon, BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';

afterEach(cleanup);

const LIGHT = 'data:image/svg+xml;base64,PHN2Zy8+';
const DARK = 'data:image/svg+xml;base64,PHN2ZyAvPg==';
const FALLBACK = <span data-fallback="true" />;

function view(
  seed: string | undefined,
  icons: ReadonlyMap<string, { src: string; darkSrc?: string }>,
) {
  return render(
    <BrandIconProvider icons={icons}>
      <BrandIcon seed={seed} fallback={FALLBACK} />
    </BrandIconProvider>,
  );
}

describe('BrandIcon', () => {
  it('声明过的种子画声明里的图，不画占位', () => {
    const { container } = view('alpha', new Map([['alpha', { src: LIGHT }]]));

    expect(container.querySelector('[data-brand-icon="light"]')?.getAttribute('src')).toBe(LIGHT);
    expect(container.querySelector('[data-fallback]')).toBeNull();
  });

  it('声明了暗色档时亮暗各一张，缺省时只有一张', () => {
    const both = view('alpha', new Map([['alpha', { src: LIGHT, darkSrc: DARK }]]));
    expect(both.container.querySelector('[data-brand-icon="dark"]')?.getAttribute('src')).toBe(
      DARK,
    );
    cleanup();
    const single = view('alpha', new Map([['alpha', { src: LIGHT }]]));
    expect(single.container.querySelectorAll('[data-brand-icon]')).toHaveLength(1);
  });

  it('没有声明（或没有种子）时画占位，不拿别人的图顶', () => {
    const icons = new Map([['alpha', { src: LIGHT }]]);

    expect(view('beta', icons).container.querySelector('[data-fallback]')).not.toBeNull();
    cleanup();
    expect(view(undefined, icons).container.querySelector('[data-fallback]')).not.toBeNull();
    cleanup();
    expect(
      render(<BrandIcon seed="alpha" fallback={FALLBACK} />).container.querySelector(
        '[data-brand-icon]',
      ),
    ).toBeNull();
  });

  it('外链图像一律不画，退回占位', () => {
    const { container } = view(
      'alpha',
      new Map([['alpha', { src: 'https://example.invalid/a.png' }]]),
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-fallback]')).not.toBeNull();
  });
});
