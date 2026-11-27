import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SystemSettingsProvider } from '@/features/diagnostics/application/system-context.js';
import type { SystemPort } from '@/features/diagnostics/data/system-port.js';
import { DiagnosticsExportDialog } from '@/features/diagnostics/ui/DiagnosticsExportDialog.js';
import type { DiagnosticPreview } from '@/features/diagnostics/model/system-types.js';

const preview = (snapshotId: string): DiagnosticPreview => ({
  snapshotId,
  expiresAt: Date.now() + 600_000,
  bytes: 10,
  sha256: 'verified',
  payload: { entries: [], issues: [] },
});
const wrapper = (port: SystemPort) => (
  <SystemSettingsProvider port={port} tasks={[]} sources={[]} openTask={() => undefined}>
    <DiagnosticsExportDialog onClose={() => undefined} />
  </SystemSettingsProvider>
);
it('连接变化丢弃旧预览结果，新连接可重新准备且只导出所见快照', async () => {
  let finish!: (value: unknown) => void;
  const first = vi.fn(async (method: string) =>
    method === 'diagnostics.prepare'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : [],
  );
  const second = vi.fn(async (method: string) => {
    if (method === 'diagnostics.prepare') {
      return preview('new');
    }
    if (method === 'diagnostics.export-preview') {
      return {
        fileName: 'diagnostics.json',
        text: `${JSON.stringify(preview('new').payload, null, 2)}\n`,
        sha256: 'verified',
      };
    }
    return [];
  });
  const downloaded = vi.fn(async () => undefined);
  const portA = { request: first, download: downloaded } as unknown as SystemPort;
  const portB = { request: second, download: downloaded } as unknown as SystemPort;
  const view = render(wrapper(portA));
  fireEvent.click(await screen.findByRole('button', { name: '准备预览' }));
  await waitFor(() =>
    expect(first).toHaveBeenCalledWith('diagnostics.prepare', {
      includeRecentErrors: false,
      contributionKeys: [],
    }),
  );
  view.rerender(wrapper(portB));
  await act(async () => finish(preview('old')));
  fireEvent.click(screen.getByRole('button', { name: '准备预览' }));
  await waitFor(() =>
    expect(second).toHaveBeenCalledWith('diagnostics.prepare', {
      includeRecentErrors: false,
      contributionKeys: [],
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: '导出JSON' }));
  await waitFor(() =>
    expect(downloaded).toHaveBeenCalledWith(
      expect.objectContaining({
        text: `${JSON.stringify(preview('new').payload, null, 2)}\n`,
        sha256: 'verified',
      }),
    ),
  );
  expect(first).toHaveBeenCalledWith('diagnostics.discard', { snapshotId: 'old' });
});
