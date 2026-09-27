import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StandaloneDesktopPet } from '@/features/conversation/ui/composer/StandaloneDesktopPet.js';

const channels: MockBroadcastChannel[] = [];

class MockBroadcastChannel {
  onmessage: ((event: MessageEvent) => void) | null = null;
  readonly posted: unknown[] = [];

  constructor(readonly name: string) {
    channels.push(this);
  }

  close() {}

  postMessage(message: unknown) {
    this.posted.push(message);
  }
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
  it('启动时恢复保存的显隐状态，并从工具栏只关闭桌宠', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const onRestoreVisibility = vi.fn(async () => true);
    const onWindowResize = vi.fn(async () => true);
    const onClose = vi.fn(async () => true);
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
        onClose={onClose}
        onRestoreVisibility={onRestoreVisibility}
        onWindowResize={onWindowResize}
      />,
    );

    await waitFor(() => expect(onRestoreVisibility).toHaveBeenCalledWith(true));
    await waitFor(() => expect(onWindowResize).toHaveBeenCalledWith(4));
    fireEvent.click(view.getByRole('main'));
    fireEvent.click(view.getByRole('button', { name: '关闭桌面宠物' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(channels[0]?.posted).toContainEqual({ type: 'visibility-request', visible: false });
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
        onClose={async () => true}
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

describe('独立桌宠窗口的动作条带与主题光效', () => {
  it('从快照启用的内置宠物加载高清动作条带、清晰逐帧与主题光效', () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const view = render(
      <StandaloneDesktopPet
        initialSnapshot={{
          visible: true,
          selectedPetId: 'azure-muse',
          petScale: 1,
          phase: 'idle',
          pet: {
            id: 'azure-muse',
            name: '蓝霜缪斯',
            description: '内置动画宠物',
            origin: 'builtin',
            spritesheet: '/assets/pets/azure-muse.webp',
            hdSpritesheet: '/assets/pets/hd/azure-muse.webp',
            motion: {
              schemaVersion: 1,
              renderer: 'topos-webgl-v1',
              cellWidth: 192,
              cellHeight: 208,
              pixelRatio: 3,
              actions: Array.from({ length: 9 }, (_, row) => ({
                id:
                  [
                    'idle',
                    'run-right',
                    'run-left',
                    'wave',
                    'jump',
                    'failed',
                    'waiting',
                    'working',
                    'review',
                  ][row] ?? 'idle',
                row,
                strip: `/assets/pets/actions/azure-muse/row-${String(row)}.webp`,
                keyFrameCount: 6,
                textureFrameCount: 18,
                loopFrameCount: 18,
                onceFrameCount: 16,
                fps: 8,
                interpolate: false,
                blockedBlendFrames: [],
              })),
            },
            aura: {
              halo: '/assets/pets/aura/azure-muse-halo.webp',
              particles: '/assets/pets/aura/azure-muse-particles.webp',
            },
            spriteVersionNumber: 2,
            columns: 8,
            rows: 11,
            cellWidth: 192,
            cellHeight: 208,
          },
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        onWindowDrag={async () => true}
        onClose={async () => true}
        onRestoreVisibility={async () => true}
        onWindowResize={async () => true}
      />,
    );
    const sprite = view.container.querySelector('[data-pet-frame-index]') as HTMLElement;
    const canvas = view.container.querySelector('[data-pet-renderer="webgl"]') as HTMLElement;

    expect(canvas.dataset.petSource).toContain('/assets/pets/actions/azure-muse/row-0.webp');
    expect(canvas.dataset.petFrameInterpolation).toBe('false');
    expect(sprite.style.backgroundImage).toContain('/assets/pets/azure-muse.webp');
    const halo = view.container.querySelector('[data-pet-aura-layer="halo"]') as HTMLElement;
    expect(halo.style.backgroundImage).toContain('/assets/pets/aura/azure-muse-halo.webp');
  });
});
