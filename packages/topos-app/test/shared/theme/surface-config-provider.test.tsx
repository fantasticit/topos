import { act, cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { useContext, useEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('style');
  delete document.documentElement.dataset.scheme;
});

it('插件主题跟随宿主实时字号且不重建未保存输入', async () => {
  const mounted = vi.fn();
  function Draft() {
    const config = useContext(ConfigProvider.ConfigContext);
    useEffect(mounted, []);
    return (
      <input aria-label="草稿" defaultValue="未保存" data-size={config.theme?.token?.fontSize} />
    );
  }
  document.documentElement.dataset.scheme = 'light';
  document.documentElement.style.setProperty('--type-size', '14px');
  render(
    <SurfaceConfigProvider scheme="light" typeSize={14}>
      <Draft />
    </SurfaceConfigProvider>,
  );
  const input = screen.getByRole('textbox');
  await act(async () => {
    document.documentElement.style.setProperty('--type-size', '18px');
  });
  expect(input.getAttribute('data-size')).toBe('18');
  expect(screen.getByRole('textbox')).toBe(input);
  expect((input as HTMLInputElement).value).toBe('未保存');
  expect(mounted).toHaveBeenCalledTimes(1);
});
