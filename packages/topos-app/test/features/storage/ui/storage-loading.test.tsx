import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskArchiveSettings } from '@/features/storage/ui/TaskArchiveSettings.js';
import { StorageCenter } from '@/features/storage/ui/StorageCenter.js';
import type { StoragePort, StoragePreferences } from '@/features/storage/model/types.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const preferences: StoragePreferences = {
  schemaVersion: 1,
  revision: 7,
  directories: {},
  archive: { enabled: false, days: 30 },
  historyWarning: { muted: false },
};
const hanging = () => new Promise<never>(() => undefined);
it('归档读取超时可重试，迟到结果不能覆盖当前修订', async () => {
  vi.useFakeTimers();
  let finish!: (value: StoragePreferences) => void;
  const read = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ ...preferences, revision: 8 });
  const update = vi.fn(async () => ({
    ...preferences,
    revision: 9,
    archive: { enabled: true, days: 30 },
  }));
  const port = {
    preferences: read,
    update,
    archiveStatus: async () => null,
  } as unknown as StoragePort;
  const view = render(<TaskArchiveSettings port={port} visible />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(view.queryByRole('alert')).not.toBeNull();
  fireEvent.click(view.getByRole('button'));
  await act(async () => undefined);
  await act(async () => {
    finish(preferences);
  });
  fireEvent.click(view.getByRole('switch'));
  await act(async () => undefined);
  expect(update).toHaveBeenCalledWith(8, { archive: { enabled: true, days: 30 } });
});
it('目录挂起不阻塞占用，偏好挂起也不阻塞占用请求', async () => {
  vi.useFakeTimers();
  const usage = vi.fn(async () => ({
    checkedAt: 1,
    complete: true,
    issues: [],
    parts: { history: 1, backups: 0, other: 0 },
  }));
  const port = {
    preferences: hanging,
    directories: hanging,
    usage,
    plan: async () => null,
    receipts: async () => [],
  } as unknown as StoragePort;
  const view = render(
    <StorageCenter
      port={port}
      visible
      tab="storage"
      section={undefined}
      navigate={vi.fn()}
      setDirty={vi.fn()}
    />,
  );
  await act(async () => undefined);
  expect(usage).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(view.queryByRole('alert')).not.toBeNull();
  expect(view.container.querySelector('[data-settings-section="usage"]')).not.toBeNull();
});
