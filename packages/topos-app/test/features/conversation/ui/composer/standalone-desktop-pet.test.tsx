import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StandaloneDesktopPet } from '@/features/conversation/ui/composer/StandaloneDesktopPet.js';

const channels: MockBroadcastChannel[] = [];

class MockBroadcastChannel {
  onmessage: ((event: MessageEvent) => void) | null = null;

  constructor(readonly name: string) {
    channels.push(this);
  }

  close() {}
}

afterEach(() => {
  cleanup();
  channels.length = 0;
  vi.unstubAllGlobals();
});

function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('独立桌宠窗口', () => {
  it('启动时恢复保存的显隐状态，并从工具栏完整退出应用', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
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

  it('连续缩放按原生窗口完成顺序应用，旧请求不能覆盖新尺寸', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const initial = deferred();
    const first = deferred();
    const onWindowResize = vi
      .fn<(scale: number) => Promise<boolean>>()
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(first.promise);
    const onRestoreVisibility = vi.fn(async () => true);
    const view = render(
      <StandaloneDesktopPet
        initialSnapshot={{
          visible: true,
          selectedPetId: 'xiaoda-v1',
          petScale: 1,
          phase: 'idle',
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        onWindowDrag={async () => true}
        onQuit={async () => true}
        onRestoreVisibility={onRestoreVisibility}
        onWindowResize={onWindowResize}
      />,
    );
    await waitFor(() => expect(onWindowResize).toHaveBeenCalledWith(1));
    const channel = channels[0];
    expect(channel).toBeDefined();

    await act(async () => {
      channel?.onmessage?.({
        data: { visible: true, selectedPetId: 'xiaoda-v1', petScale: 0.7 },
      } as MessageEvent);
      channel?.onmessage?.({
        data: { visible: true, selectedPetId: 'xiaoda-v1', petScale: 4 },
      } as MessageEvent);
    });
    expect(onWindowResize).toHaveBeenCalledTimes(1);
    expect(onRestoreVisibility).not.toHaveBeenCalled();

    await act(async () => initial.resolve(true));
    await waitFor(() => expect(onWindowResize).toHaveBeenLastCalledWith(4));
    expect(onWindowResize).toHaveBeenCalledTimes(2);
    expect(onRestoreVisibility).not.toHaveBeenCalled();

    await act(async () => first.resolve(true));
    await waitFor(() =>
      expect(view.getByRole('button', { name: /拖动可移动/ }).style.width).toBe('768px'),
    );
    expect(onRestoreVisibility).toHaveBeenCalledOnce();
    expect(onRestoreVisibility).toHaveBeenCalledWith(true);
  });
});
