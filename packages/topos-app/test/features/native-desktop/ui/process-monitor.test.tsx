import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessMonitor } from '@/features/native-desktop/index.js';

afterEach(cleanup);

describe('资源监视器', () => {
  it('先选择进程并获取一次性确认，再允许结束', async () => {
    const call = vi.fn(async (method: string) => {
      if (method.endsWith('termination-preview')) {
        return { token: 'one-use', expiresAt: Date.now() + 30_000 };
      }
      return {
        state: 'ready',
        revision: 4,
        entries: [
          {
            opaqueRef: 'opaque',
            pid: 123,
            cpuPercent: null,
            rssBytes: 1024,
            processCount: 1,
            canTerminate: true,
          },
        ],
      };
    });
    render(<ProcessMonitor call={call} visible />);
    fireEvent.click(await screen.findByText('123'));
    fireEvent.click(screen.getByRole('button', { name: '结束所选进程' }));
    const dialog = await screen.findByRole('dialog');
    expect(call).toHaveBeenCalledWith('desktop.processes.termination-preview', {
      opaqueRef: 'opaque',
      sampleRevision: 4,
    });
    expect(call).not.toHaveBeenCalledWith('desktop.processes.terminate', expect.anything());
    fireEvent.click(within(dialog).getByRole('button', { name: '结束进程' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('desktop.processes.terminate', {
        token: 'one-use',
        force: true,
      }),
    );
  });
  it('失效快照不能提供结束入口', async () => {
    const call = vi.fn(async () => ({
      state: 'unavailable',
      revision: 4,
      stale: true,
      entries: [
        {
          opaqueRef: 'opaque',
          pid: 123,
          cpuPercent: null,
          rssBytes: null,
          processCount: 1,
          canTerminate: true,
        },
      ],
    }));
    render(<ProcessMonitor call={call} visible />);
    fireEvent.click(await screen.findByText('123'));
    expect(screen.queryByRole('button', { name: '结束所选进程' })).toBeNull();
  });
});
