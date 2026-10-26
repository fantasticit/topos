import { useEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarAppearance } from '@/surface/appearance.js';
import * as themes from '@topos/ui/shared/theme/antd-theme.js';

afterEach(() => {
  delete document.documentElement.dataset.scheme;
  document.documentElement.style.removeProperty('--type-size');
  vi.restoreAllMocks();
});

it('外观变化更新配置并保留子树与未保存输入，卸载后停止观察', async () => {
  const themeOf = vi.spyOn(themes, 'antdTheme');
  const mounted = vi.fn();
  function Draft() {
    useEffect(mounted, []);
    return <input aria-label="草稿" defaultValue="尚未保存" />;
  }
  document.documentElement.dataset.scheme = 'light';
  const view = render(
    <CalendarAppearance initialTheme={{}}>
      <Draft />
    </CalendarAppearance>,
  );
  const input = screen.getByRole('textbox');
  themeOf.mockClear();
  await act(async () => {
    document.documentElement.dataset.scheme = 'dark';
    document.documentElement.style.setProperty('--type-size', '18px');
  });
  expect(themeOf).toHaveBeenCalledWith('dark', 18);
  expect(screen.getByRole('textbox')).toBe(input);
  expect((input as HTMLInputElement).value).toBe('尚未保存');
  expect(mounted).toHaveBeenCalledTimes(1);
  view.unmount();
  themeOf.mockClear();
  await act(async () => {
    document.documentElement.dataset.scheme = 'light';
  });
  expect(themeOf).not.toHaveBeenCalled();
});
