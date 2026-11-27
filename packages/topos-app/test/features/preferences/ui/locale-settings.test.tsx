import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocaleSettings } from '@/features/preferences/ui/LocaleSettings.js';
afterEach(() => {
  cleanup();
  document.documentElement.lang = 'zh-CN';
});
it('显示语言使用独立偏好版本保存，不修改回答语言', async () => {
  let requested = 'zh-CN';
  let revision = 4;
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'locale.preferences.set') {
      expect(params).toEqual({ requested: 'en', expectedRevision: 4 });
      requested = 'en';
      revision++;
    }
    return { revision, requested, effectiveLocale: requested };
  });
  render(<LocaleSettings call={call} visible />);
  await waitFor(() =>
    expect((screen.getByRole('combobox') as HTMLInputElement).disabled).toBe(false),
  );
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByText('English'));
  await waitFor(() => expect(document.documentElement.lang).toBe('en'));
  expect(call.mock.calls.filter(([method]) => method.endsWith('.set'))).toEqual([
    ['locale.preferences.set', { requested: 'en', expectedRevision: 4 }],
  ]);
});
