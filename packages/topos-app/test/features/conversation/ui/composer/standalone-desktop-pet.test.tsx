import { act, cleanup, createEvent, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StandaloneDesktopPet } from '@/features/conversation/ui/composer/StandaloneDesktopPet.js';
import { standalonePetSnapshotOf } from '@/platform/desktop/standalone-pet-window.js';
import { BUILT_IN_ANIMATED_PETS, DESKTOP_PET_ACTION_IDS } from '@topos/plugin-desktop-pet/browser';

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

beforeEach(() => {
  // 缺省随机数落在「待机」档，首段片段确定。
  vi.spyOn(Math, 'random').mockReturnValue(0.1);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  channels.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const WINDOW_PROPS = {
  snapshotOf: standalonePetSnapshotOf,
  windowPort: { geometry: async () => null, moveTo: async () => true },
  onHitRegion: async () => true,
  onInputBusy: async () => true,
};

/** jsdom 没有 PointerEvent：手动补上外壳要读的字段，事件才会真的走进手势。 */
function pointer(target: HTMLElement, type: 'pointerDown' | 'pointerUp'): void {
  const event = createEvent[type](target);
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: 50 },
    clientY: { value: 50 },
    pointerId: { value: 1 },
  });
  fireEvent(target, event);
}

const tap = (target: HTMLElement) => {
  pointer(target, 'pointerDown');
  pointer(target, 'pointerUp');
};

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
          selectedPetId: 'mai-senpai',
          petScale: 4,
          phase: 'idle',
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        {...WINDOW_PROPS}
        onClose={onClose}
        onRestoreVisibility={onRestoreVisibility}
        onWindowResize={onWindowResize}
      />,
    );

    await waitFor(() => expect(onRestoreVisibility).toHaveBeenCalledWith(true));
    await waitFor(() => expect(onWindowResize).toHaveBeenCalledWith(4));
    fireEvent.contextMenu(view.getByRole('button', { name: /拖动可移动/ }));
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
          selectedPetId: 'mai-senpai',
          petScale: 1,
          phase: 'idle',
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        {...WINDOW_PROPS}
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
        data: { visible: true, selectedPetId: 'mai-senpai', petScale: 0.7 },
      } as MessageEvent);
      channel?.onmessage?.({
        data: { visible: true, selectedPetId: 'mai-senpai', petScale: 4 },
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

  it('忽略视频片段中夹带版本字段的广播快照', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const onWindowResize = vi.fn(async () => true);
    const videoPet = BUILT_IN_ANIMATED_PETS.find((pet) => pet.video !== undefined);
    const video = videoPet?.video;
    expect(video).toBeDefined();
    if (videoPet === undefined || video === undefined) {
      return;
    }
    const idle = video.clips.idle;
    expect(idle).toBeDefined();
    if (idle === undefined) {
      return;
    }
    const view = render(
      <StandaloneDesktopPet
        initialSnapshot={{ visible: true, selectedPetId: 'mai-senpai', petScale: 1, phase: 'idle' }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        {...WINDOW_PROPS}
        onClose={async () => true}
        onRestoreVisibility={async () => true}
        onWindowResize={onWindowResize}
      />,
    );
    await waitFor(() => expect(onWindowResize).toHaveBeenCalledWith(1));

    await act(async () => {
      channels[0]?.onmessage?.({
        data: {
          visible: true,
          selectedPetId: videoPet.id,
          petScale: 4,
          phase: 'running',
          pet: {
            ...videoPet,
            video: {
              ...video,
              clips: {
                ...video.clips,
                idle: { ...idle, schemaVersion: 2 },
              },
            },
          },
        },
      } as MessageEvent);
    });

    expect(onWindowResize).not.toHaveBeenCalledWith(4);
    expect(view.getByRole('button', { name: /拖动可移动/ }).style.width).toBe('192px');
  });
});

describe('独立桌宠窗口的动作条带与主题光效', () => {
  it('从快照启用的内置宠物加载高清图集与主题光效', () => {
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
              renderer: 'topos-webgl',
              cellWidth: 192,
              cellHeight: 208,
              pixelRatio: 3,
              actions: Array.from({ length: 9 }, (_, row) => ({
                id: DESKTOP_PET_ACTION_IDS[row] ?? 'idle',
                row,
                strip: `/assets/pets/actions/azure-muse/row-${String(row)}.webp`,
                keyFrameCount: 6,
                textureFrameCount: 24,
                loopFrameCount: 24,
                onceFrameCount: 24,
                fps: 24,
                interpolate: false,
                blockedBlendFrames: [],
              })),
            },
            aura: {
              halo: '/assets/pets/aura/azure-muse-halo.webp',
              particles: '/assets/pets/aura/azure-muse-particles.webp',
            },
            columns: 8,
            rows: 11,
            cellWidth: 192,
            cellHeight: 208,
          },
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        {...WINDOW_PROPS}
        onClose={async () => true}
        onRestoreVisibility={async () => true}
        onWindowResize={async () => true}
      />,
    );
    const layer = view.container.querySelector('[data-pet-source]') as HTMLElement;

    // 动作一律取高清图集里的真实关键帧，不再用插值出来的动作条带。
    expect(layer.dataset.petSource).toBe('/assets/pets/hd/azure-muse.webp');
    expect(layer.style.backgroundImage).toContain('/assets/pets/hd/azure-muse.webp');
    const halo = view.container.querySelector('[data-pet-aura-layer="halo"]') as HTMLElement;
    expect(halo.style.backgroundImage).toContain('/assets/pets/aura/azure-muse-halo.webp');
  });
});

describe('独立桌宠窗口的点击穿透与快捷栏', () => {
  it('上报身体区；右键打开快捷栏期间整窗可交互，左键不打开快捷栏', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const onHitRegion = vi.fn(async () => true);
    const onInputBusy = vi.fn(async () => true);
    const view = render(
      <StandaloneDesktopPet
        initialSnapshot={{ visible: true, selectedPetId: 'mai-senpai', petScale: 1, phase: 'idle' }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        {...WINDOW_PROPS}
        onHitRegion={onHitRegion}
        onInputBusy={onInputBusy}
        onClose={async () => true}
        onRestoreVisibility={async () => true}
        onWindowResize={async () => true}
      />,
    );
    expect(onHitRegion).toHaveBeenCalled();
    expect(onInputBusy).toHaveBeenLastCalledWith(false);
    const pet = view.getByRole('button', { name: /拖动可移动/ });
    const surface = view.getByRole('main');

    tap(pet);
    expect(surface.dataset.toolbarOpen).toBe('false');

    fireEvent.contextMenu(pet);
    expect(surface.dataset.toolbarOpen).toBe('true');
    await waitFor(() => expect(onInputBusy).toHaveBeenLastCalledWith(true));

    fireEvent.pointerDown(surface);
    expect(surface.dataset.toolbarOpen).toBe('false');
    await waitFor(() => expect(onInputBusy).toHaveBeenLastCalledWith(false));
  });

  // 麻衣学姐带视频档案（视频引擎），蔷薇女仆只有图集（图集引擎）：两套装配都要接上双击。
  it.each([
    ['mai-senpai', 'video'],
    ['rose-maid', 'atlas'],
  ])('双击桌宠打开快捷操作，再双击收起（%s）', (petId, engine) => {
    const asset = BUILT_IN_ANIMATED_PETS.find((one) => one.id === petId);
    const view = render(
      <StandaloneDesktopPet
        initialSnapshot={{
          visible: true,
          selectedPetId: petId,
          petScale: 1,
          phase: 'idle',
          ...(asset === undefined ? {} : { pet: asset }),
        }}
        channelName="test.desktop-pet"
        onShowMain={async () => true}
        {...WINDOW_PROPS}
        onHitRegion={async () => true}
        onInputBusy={async () => true}
        onClose={async () => true}
        onRestoreVisibility={async () => true}
        onWindowResize={async () => true}
      />,
    );
    const pet = view.getByRole('button', { name: /双击或右键打开快捷操作/ });
    expect(pet.dataset.petEngine).toBe(engine);
    const surface = view.getByRole('main');
    tap(pet);
    expect(surface.dataset.toolbarOpen).toBe('false');
    tap(pet);
    expect(surface.dataset.toolbarOpen).toBe('true');
    tap(pet);
    tap(pet);
    expect(surface.dataset.toolbarOpen).toBe('false');
  });
});
