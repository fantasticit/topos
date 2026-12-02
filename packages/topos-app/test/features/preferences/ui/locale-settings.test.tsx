import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocaleSettings } from '@/features/preferences/ui/LocaleSettings.js';
import { interfaceLocale } from '@/shared/i18n/locale.js';

afterEach(() => {
  cleanup();
  document.documentElement.lang = 'zh-CN';
  vi.restoreAllMocks();
});
it('不完整语言不进入可选列表，旧宿主返回英文也规范化为简体中文', async () => {
  document.documentElement.lang = 'en-US';
  expect(interfaceLocale()).toBe('zh-CN');
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-US');
  const call = vi.fn(async () => ({ revision: 4, requested: 'system', effectiveLocale: 'en' }));
  render(<LocaleSettings call={call} visible />);
  await waitFor(() => expect(document.documentElement.lang).toBe('zh-CN'));
  expect(interfaceLocale()).toBe('zh-CN');
  expect(screen.getAllByRole('combobox')).toHaveLength(1);
  fireEvent.mouseDown(screen.getByRole('combobox'));
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
  expect(call.mock.calls).toEqual([['locale.preferences.get', {}]]);
});
