import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StandaloneDesktopPet } from '@/features/conversation/ui/composer/StandaloneDesktopPet.js';

afterEach(cleanup);

describe('独立桌宠窗口', () => {
  it('启动时恢复保存的显隐状态，并从工具栏完整退出应用', async () => {
    const onRestoreVisibility = vi.fn(async () => true);
    const onWindowResize = vi.fn(async () => true);
    const onQuit = vi.fn(async () => true);
    const view = render(
      <StandaloneDesktopPet
        initialSnapshot={{
          visible: true,
          selectedPetId: 'xiaoda-v1',
          petScale: 4,
          phase: 'idle',
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        onWindowDrag={async () => true}
        onQuit={onQuit}
        onRestoreVisibility={onRestoreVisibility}
        onWindowResize={onWindowResize}
      />,
    );

    await waitFor(() => expect(onRestoreVisibility).toHaveBeenCalledWith(true));
    await waitFor(() => expect(onWindowResize).toHaveBeenCalledWith(4));
    fireEvent.click(view.getByRole('main'));
    fireEvent.click(view.getByRole('button', { name: '退出小搭' }));
    expect(onQuit).toHaveBeenCalledOnce();
  });
});
