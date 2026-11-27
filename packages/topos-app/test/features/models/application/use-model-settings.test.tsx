import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useModelSettings } from '@/features/models/application/use-model-settings.js';
import type { ModelAction } from '@/features/models/model/model-management.js';

afterEach(cleanup);
const state = (revision: number) => ({
  revision,
  groups: [],
  sourceOrder: [],
  hiddenProfileIds: [],
  grouping: 'provider',
});
describe('模型设置端口代际', () => {
  it('换端口后旧保存结果和旧刷新回调不覆盖新配置', async () => {
    let finish!: (value: unknown) => void;
    const saving = new Promise((resolve) => {
      finish = resolve;
    });
    const first: ModelAction = vi.fn(async (method) =>
      method === 'model.presentation.update' ? saving : state(1),
    );
    const second: ModelAction = vi.fn(async () => state(8));
    const view = renderHook(({ run }) => useModelSettings(run), { initialProps: { run: first } });
    await waitFor(() => expect(view.result.current.settings?.revision).toBe(1));
    const oldReload = view.result.current.reload;
    let pending!: Promise<void>;
    act(() => {
      pending = view.result.current.update({ hiddenProfileIds: ['p'] });
    });
    view.rerender({ run: second });
    await waitFor(() => expect(view.result.current.settings?.revision).toBe(8));
    await act(async () => {
      finish(state(2));
      await pending;
      await oldReload();
    });
    expect(view.result.current.settings?.revision).toBe(8);
  });
});
