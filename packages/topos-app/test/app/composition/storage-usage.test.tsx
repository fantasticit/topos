import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import type { StorageCall } from '@/features/storage/data/index.js';
import type { StorageUsage } from '@/features/storage/model/types.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const usage: StorageUsage = {
  checkedAt: 1,
  complete: true,
  issues: [],
  parts: { history: 1234, backups: 0, other: 0 },
};
function storageCall(read: () => Promise<StorageUsage>) {
  return vi.fn(async (method: string, _params: Record<string, unknown>) => {
    if (method === 'storage.usage.refresh') {
      return read();
    }
    if (method === 'storage.preferences.read') {
      return {
        schemaVersion: 1,
        revision: 1,
        directories: {},
        archive: { enabled: false, days: 30 },
        historyWarning: { muted: false },
      };
    }
    if (method === 'storage.directories.read') {
      return {};
    }
    return method === 'storage.history.receipts' ? [] : null;
  });
}
function surface(call: StorageCall, connection: object, dispatch: () => void) {
  return (
    <AppSettings
      initialPane="storage"
      storageCall={call}
      storageConnectionKey={connection}
      pluginConfigs={[]}
      dispatch={dispatch}
    />
  );
}
function usageRegion(container: HTMLElement) {
  return within(container.querySelector<HTMLElement>('[data-settings-section="usage"]')!);
}
it('宿主输入每轮更新时保留计量请求，结果能退出等待并展示分项', async () => {
  vi.useFakeTimers();
  let finish!: (value: StorageUsage) => void;
  const read = vi.fn(() => new Promise<StorageUsage>((resolve) => (finish = resolve)));
  const call = storageCall(read);
  const connection = {};
  const dispatch = vi.fn();
  const view = render(surface(call, connection, dispatch));
  await act(async () => undefined);
  for (let tick = 0; tick < 6; tick++) {
    view.rerender(surface((method, params) => call(method, params), connection, dispatch));
    await act(async () => vi.advanceTimersByTimeAsync(500));
  }
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => finish(usage));
  expect(usageRegion(view.container).getAllByRole('progressbar').length).toBeGreaterThan(0);
  expect(
    (usageRegion(view.container).getAllByRole('button')[0] as HTMLButtonElement).disabled,
  ).toBe(false);
});
it('请求失败释放等待，重试可成功，不自动重复扫描', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('读取被拒绝')).mockResolvedValue(usage);
  const view = render(surface(storageCall(read), {}, vi.fn()));
  await act(async () => undefined);
  const region = usageRegion(view.container);
  expect(region.getByRole('alert')).not.toBeNull();
  const refresh = region.getAllByRole('button')[0]!;
  expect((refresh as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(refresh);
  await act(async () => undefined);
  expect(region.queryByRole('alert')).toBeNull();
  expect(region.getAllByRole('progressbar').length).toBeGreaterThan(0);
  expect(read).toHaveBeenCalledTimes(2);
});
it('挂起请求在上限后退出等待，重试后迟到结果不能覆盖新计量', async () => {
  vi.useFakeTimers();
  let finish!: (value: StorageUsage) => void;
  const read = vi
    .fn()
    .mockImplementationOnce(() => new Promise<StorageUsage>((resolve) => (finish = resolve)))
    .mockResolvedValue(usage);
  const view = render(surface(storageCall(read), {}, vi.fn()));
  await act(async () => undefined);
  const region = usageRegion(view.container);
  expect((region.getAllByRole('button')[0] as HTMLButtonElement).disabled).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(region.getByRole('alert')).not.toBeNull();
  expect((region.getAllByRole('button')[0] as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(region.getAllByRole('button')[0]!);
  await act(async () => undefined);
  await act(async () => finish({ ...usage, parts: null, complete: false }));
  expect(region.queryByRole('alert')).toBeNull();
  expect(region.getAllByRole('progressbar').length).toBeGreaterThan(0);
  expect(read).toHaveBeenCalledTimes(2);
});

it('分项管理复用历史确认入口和备份目录端口', async () => {
  const call = storageCall(async () => usage);
  const view = render(surface(call, {}, vi.fn()));
  await act(async () => undefined);
  const buttons = usageRegion(view.container).getAllByRole('button');
  fireEvent.click(buttons[1]!);
  expect(document.activeElement?.getAttribute('data-settings-section')).toBe('history');
  fireEvent.click(buttons[2]!);
  await act(async () => undefined);
  expect(call).toHaveBeenCalledWith('storage.directory.reveal', { kind: 'backup' });
});
