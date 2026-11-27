import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OnlineUpdateDialog } from '@/features/diagnostics/ui/OnlineUpdateDialog.js';
it('安装只从已就绪的签名更新入口调用，失败可重新检查', () => {
  const execute = vi.fn(async () => undefined);
  const view = render(
    <OnlineUpdateDialog
      state={{ phase: 'available', route: 'signed' }}
      execute={execute}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '下载更新' }));
  expect(execute).toHaveBeenCalledWith('download');
  view.rerender(
    <OnlineUpdateDialog
      state={{ phase: 'ready', route: 'signed' }}
      execute={execute}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '重启并安装' }));
  expect(execute).toHaveBeenCalledWith('install');
  view.rerender(
    <OnlineUpdateDialog state={{ phase: 'failed' }} execute={execute} onClose={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  expect(execute).toHaveBeenCalledWith('check');
});
