import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProviderIcon } from '@/surface/shared/ProviderIcon.js';
import { EXTERNAL_PROVIDER_ICONS } from '@/surface/shared/provider-brand-icons.js';

afterEach(cleanup);

it('Antigravity 资源能通过图标组件的内嵌校验并提供有效 PNG', () => {
  const { container } = render(
    <ProviderIcon provider="antigravity" icon={EXTERNAL_PROVIDER_ICONS.antigravity} size={24} />,
  );
  const image = container.querySelector('img');
  expect(image).not.toBeNull();
  const source = image?.getAttribute('src') ?? '';
  expect(source.startsWith('data:image/png;base64,')).toBe(true);
  expect(
    Array.from(atob(source.split(',')[1] ?? '').slice(0, 8), (char) => char.charCodeAt(0)),
  ).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
});
