import { act, cleanup, fireEvent, render as renderView, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LaunchpadSuggestions } from '@/app/composition/Launchpad.js';
import { GeneralCenter } from '@/features/preferences/ui/GeneralCenter.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import {
  homeSuggestionsStore,
  readHomeSuggestionsHidden,
  saveHomeSuggestionsHidden,
} from '@/features/preferences/data/home-suggestions-storage.js';
import {
  HomeSuggestionsProvider,
  useHomeSuggestions,
} from '@/features/preferences/application/use-home-suggestions.js';

const render = (ui: import('react').ReactNode) =>
  renderView(<HomeSuggestionsProvider value={homeSuggestionsStore}>{ui}</HomeSuggestionsProvider>);

function Suggestions({ prefill }: { prefill: (text: string) => void }) {
  return (
    <TaskRuntimeProvider
      bridge={undefined}
      workspaceId="w1"
      workspaces={[]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={prefill}
      configureModel={() => undefined}
      modelReady={false}
    >
      <LaunchpadSuggestions />
    </TaskRuntimeProvider>
  );
}

function PreferenceProbe({ record }: { record: (hidden: boolean) => void }) {
  const { hidden } = useHomeSuggestions();
  record(hidden);
  return null;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

it('轮换实际模板，点击只填入草稿，回到首批不改变原始内容', () => {
  const prefill = vi.fn();
  const view = render(<Suggestions prefill={prefill} />);
  const selectBatch = () => {
    for (const button of [...view.container.querySelectorAll<HTMLButtonElement>('button[title]')]) {
      fireEvent.click(button);
    }
  };
  selectBatch();
  const first = prefill.mock.calls.map(([prompt]) => prompt);
  fireEvent.click(screen.getByRole('button', { name: '换一批' }));
  selectBatch();
  expect(new Set(prefill.mock.calls.map(([prompt]) => prompt)).size).toBe(8);
  prefill.mockClear();
  fireEvent.click(screen.getByRole('button', { name: '换一批' }));
  selectBatch();
  expect(prefill.mock.calls.map(([prompt]) => prompt)).toEqual(first);
});

it('隐藏后重挂仍保留偏好，设置恢复后可重新填入建议', async () => {
  const prefill = vi.fn();
  const view = render(<Suggestions prefill={prefill} />);
  fireEvent.click(screen.getByRole('button', { name: '不再显示' }));
  expect(readHomeSuggestionsHidden()).toBe(true);
  view.unmount();
  const restored = render(<Suggestions prefill={prefill} />);
  expect(screen.queryByRole('button', { name: '换一批' })).toBeNull();
  await act(async () => {
    render(
      <GeneralCenter keepAwake={false} clientNotifications={false} onSaveName={() => undefined} />,
    );
  });
  fireEvent.click(screen.getByRole('switch', { name: '首页建议' }));
  expect(readHomeSuggestionsHidden()).toBe(false);
  fireEvent.click(restored.container.querySelector<HTMLButtonElement>('button[title]')!);
  expect(prefill).toHaveBeenCalledOnce();
});

it('存储失败不广播或改变偏好，跨窗口变更通知与清除均生效', () => {
  const record = vi.fn();
  render(<PreferenceProbe record={record} />);
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage denied');
  });
  expect(() => saveHomeSuggestionsHidden(true)).toThrow();
  expect(readHomeSuggestionsHidden()).toBe(false);
  storage.mockRestore();
  act(() => saveHomeSuggestionsHidden(true));
  expect(record).toHaveBeenLastCalledWith(true);
  const key = localStorage.key(0)!;
  act(() => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  expect(record).toHaveBeenLastCalledWith(false);
  act(() => {
    localStorage.setItem(key, '1');
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
  });
  expect(record).toHaveBeenLastCalledWith(true);
});
