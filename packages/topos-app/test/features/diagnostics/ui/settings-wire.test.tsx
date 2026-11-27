import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import type { SystemPort } from '@/features/diagnostics/data/system-port.js';
it('设置真实注册页读取能力，切换范围不改模型，打开帮助和关于不触发自检', async () => {
  const request = vi.fn(async (method: string) => {
    if (method === 'usage.query') {
      return {
        snapshotId: 's',
        generatedAt: 1,
        rows: [],
        totals: {
          runs: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        cacheHitRate: null,
        issues: [],
        nextCursor: null,
      };
    }
    if (method === 'about.read') {
      return { appVersion: null, hostVersion: '1', platform: 'test', architecture: 'test' };
    }
    if (method === 'diagnostics.log-policy.read') {
      return {
        desired: { debugEnabled: false, prepareAfterCrash: false },
        effective: { debugEnabled: false, prepareAfterCrash: false },
        capabilities: { crashObservation: 'unavailable' },
      };
    }
    return [];
  });
  const port = { request, download: vi.fn() } as unknown as SystemPort;
  const view = render(<AppSettings initialPane="usage" system={port} dispatch={vi.fn()} />);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('usage.query', expect.objectContaining({ range: '30d' })),
  );
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '统计时间' }));
  fireEvent.click(
    await screen.findByText('最近7天', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('usage.query', expect.objectContaining({ range: '7d' })),
  );
  view.rerender(<AppSettings initialPane="profile" system={port} dispatch={vi.fn()} />);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('data-settings-section')).toBe('overview'),
  );
  view.rerender(<AppSettings initialPane="usage-history" system={port} dispatch={vi.fn()} />);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('data-settings-section')).toBe('history'),
  );
  expect(view.container.querySelector('[data-settings-pane="profile"]')).toBeNull();
  expect(view.container.querySelector('[data-settings-pane="usage-history"]')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), {
    target: { value: '用量历史' },
  });
  fireEvent.click(view.container.querySelector('[data-settings-pane="usage"]')!);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('data-settings-section')).toBe('history'),
  );
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '关于' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('about.read', {}));
  fireEvent.click(screen.getByRole('button', { name: '帮助' }));
  expect(
    request.mock.calls.some(([method]) => method === 'doctor.check' || method.startsWith('model.')),
  ).toBe(false);
});
