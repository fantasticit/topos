import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExecutionResourceSettings } from '@/features/native-desktop/index.js';
import { windowEdits } from '@/shared/ui/window-edit-state.js';

afterEach(cleanup);

describe('执行资源设置', () => {
  it('编辑先登记草稿，保存成功后清除草稿及写入事实，不能因表单换代卡住退出', async () => {
    let policy = {
      revision: 7,
      maxConcurrentCommands: 3,
      priority: 'low',
      capToolchainThreads: true,
    };
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'desktop.resources.save') {
        policy = { ...policy, ...(params?.patch as Partial<typeof policy>), revision: 8 };
      }
      return method.endsWith('capabilities') ? { priority: true } : policy;
    });
    const dirty = vi.fn();
    render(<ExecutionResourceSettings call={call} visible onDirty={dirty} />);
    const input = await screen.findByRole('spinbutton');
    fireEvent.change(input, { target: { value: '5' } });
    await waitFor(() => expect(windowEdits.read().dirty).toBe(true));
    expect(call).not.toHaveBeenCalledWith('desktop.resources.save', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('desktop.resources.save', {
        expectedRevision: 7,
        patch: { maxConcurrentCommands: 5, priority: 'low', capToolchainThreads: true },
      }),
    );
    await waitFor(() => expect(windowEdits.read().dirty).toBe(false));
    expect(windowEdits.read().pendingWrites).toBe(0);
    expect(dirty).toHaveBeenLastCalledWith(false);
  });
  it('按读取到的修订保存预设，保存失败仍保留当前策略', async () => {
    const policy = {
      revision: 7,
      maxConcurrentCommands: 3,
      priority: 'low',
      capToolchainThreads: true,
    };
    const call = vi.fn(async (method: string) => {
      if (method === 'desktop.resources.preset') {
        throw new Error('离线');
      }
      return method.endsWith('capabilities') ? { priority: true } : policy;
    });
    render(<ExecutionResourceSettings call={call} visible />);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '后台节能' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: '后台节能' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('desktop.resources.preset', {
        expectedRevision: 7,
        preset: 'background',
      }),
    );
    await waitFor(() =>
      expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('3'),
    );
    expect(
      call.mock.calls.filter(([method]) => method === 'desktop.resources.preset'),
    ).toHaveLength(1);
  });
});
