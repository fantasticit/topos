import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocalInferenceSettings } from '@/surface/LocalInferenceSettings.js';
afterEach(cleanup);
it('界面经显式检查加载模型，移除先确认再调用占用检查入口', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'inference.read') {
      return { revision: 0, endpoint: 'http://127.0.0.1:11434' };
    }
    if (method === 'inference.models') {
      return [{ name: 'model:tag', size: 1024 }];
    }
    return { state: 'removed' };
  });
  render(<LocalInferenceSettings client={{ callControl }} />);
  await waitFor(() => expect(callControl).toHaveBeenCalledWith('inference.read', {}));
  expect(callControl).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '检查连接' }));
  fireEvent.click(await screen.findByRole('button', { name: /移\s*除/ }));
  expect(callControl.mock.calls.some(([method]) => method === 'inference.remove')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认移除' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('inference.remove', {
      model: 'model:tag',
      confirm: true,
    }),
  );
});
