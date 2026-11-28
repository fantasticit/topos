import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
afterEach(cleanup);
it('任务管理一级页使用存储端口与真实修订保存归档政策', async () => {
  const preferences = {
    schemaVersion: 1,
    revision: 8,
    directories: {},
    archive: { enabled: false, days: 30 },
    historyWarning: {},
  };
  const call = vi.fn(async (method: string) =>
    method === 'storage.preferences.read'
      ? preferences
      : { ...preferences, revision: 9, archive: { enabled: true, days: 30 } },
  );
  render(<AppSettings initialPane="task-management" dispatch={vi.fn()} storageCall={call} />);
  fireEvent.click(await screen.findByRole('switch', { name: '自动归档闲置任务' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('storage.preferences.update', {
      revision: 8,
      patch: { archive: { enabled: true, days: 30 } },
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('switch', { name: '自动归档闲置任务' }).getAttribute('aria-checked'),
    ).toBe('true'),
  );
});
it('设置输入回调更新不重新挂载任务归档读取', async () => {
  const call = vi.fn(
    (_method: string, _params: Record<string, unknown>) => new Promise<never>(() => undefined),
  );
  const dispatch = vi.fn();
  const connection = {};
  const view = render(
    <AppSettings
      initialPane="task-management"
      dispatch={dispatch}
      storageConnectionKey={connection}
      storageCall={(method, params) => call(method, params)}
    />,
  );
  await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  view.rerender(
    <AppSettings
      initialPane="task-management"
      dispatch={dispatch}
      storageConnectionKey={connection}
      storageCall={(method, params) => call(method, params)}
    />,
  );
  await act(async () => undefined);
  expect(call).toHaveBeenCalledTimes(1);
});
