import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { SystemSettingsProvider } from '@/features/diagnostics/application/system-context.js';
import { useSystemResource } from '@/features/diagnostics/application/use-system-resource.js';
import type { SystemPort } from '@/features/diagnostics/data/system-port.js';

it('切换筛选后迟到结果不能覆盖新范围，刷新失败保留已读值', async () => {
  const pending: ((value: unknown) => void)[] = [];
  const request = vi.fn(() => new Promise((resolve) => pending.push(resolve)));
  const port = { request, download: vi.fn() } as unknown as SystemPort;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SystemSettingsProvider port={port} sources={[]} tasks={[]} openTask={() => undefined}>
      {children}
    </SystemSettingsProvider>
  );
  const { result, rerender } = renderHook(
    ({ range }) => useSystemResource<{ value: number }>('usage.query', { range }),
    { wrapper, initialProps: { range: 'all' } },
  );
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  rerender({ range: '7d' });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await act(async () => pending[1]!({ value: 2 }));
  await act(async () => pending[0]!({ value: 1 }));
  expect(result.current.data).toEqual({ value: 2 });
  request.mockRejectedValueOnce(new Error('断开'));
  await act(async () => result.current.reload());
  expect(result.current.data).toEqual({ value: 2 });
  expect(result.current.loading).toBe(false);
});
