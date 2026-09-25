import { describe, expect, it, vi } from 'vitest';

import {
  readStandalonePetSnapshot,
  resizeStandalonePet,
  quitApplication,
  setStandalonePetVisible,
  showMainWindow,
  startStandalonePetDrag,
  writeStandalonePetSnapshot,
  type StandalonePetSnapshot,
} from '@/platform/desktop/standalone-pet-window.js';

const SNAPSHOT: StandalonePetSnapshot = {
  visible: true,
  selectedPetId: 'xiaoda-v1',
  petScale: 4,
  phase: 'running',
};

describe('独立桌宠窗口桥', () => {
  it('用稳定 JSON 在两个 WebView 之间恢复桌宠状态', () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
    };
    writeStandalonePetSnapshot(storage, SNAPSHOT);
    expect(readStandalonePetSnapshot(storage)).toEqual(SNAPSHOT);
  });

  it('恢复随应用分发的动画宠物快照', () => {
    const snapshot: StandalonePetSnapshot = {
      ...SNAPSHOT,
      selectedPetId: 'mai-senpai',
      pet: {
        id: 'mai-senpai',
        name: '麻衣学姐',
        description: '内置动画宠物',
        origin: 'builtin',
        spritesheet: '/assets/mai-senpai.webp',
        spriteVersionNumber: 2,
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    };
    const serialized = JSON.stringify(snapshot);

    expect(readStandalonePetSnapshot({ getItem: () => serialized })).toEqual(snapshot);
  });

  it('坏快照明确回落，不把任意对象交给渲染器', () => {
    expect(readStandalonePetSnapshot({ getItem: () => '{"visible":"yes"}' })).toEqual({
      visible: true,
      selectedPetId: 'xiaoda-v1',
      petScale: 1,
      phase: 'idle',
    });
  });

  it('超过 400% 的旧快照回落到默认尺寸', () => {
    expect(
      readStandalonePetSnapshot({
        getItem: () => JSON.stringify({ ...SNAPSHOT, petScale: 4.1 }),
      }).petScale,
    ).toBe(1);
  });

  it('桌宠显隐与唤起主窗口只走壳命令', async () => {
    const invoke = vi.fn(async () => undefined);
    const globals = { __TAURI__: { core: { invoke } } };
    await expect(setStandalonePetVisible(globals, false)).resolves.toBe(true);
    await expect(resizeStandalonePet(globals, 4)).resolves.toBe(true);
    await expect(showMainWindow(globals)).resolves.toBe(true);
    await expect(quitApplication(globals)).resolves.toBe(true);
    expect(invoke).toHaveBeenNthCalledWith(1, 'set_desktop_pet_visible', { visible: false });
    expect(invoke).toHaveBeenNthCalledWith(2, 'set_desktop_pet_scale', { scale: 4 });
    expect(invoke).toHaveBeenNthCalledWith(3, 'show_main_window');
    expect(invoke).toHaveBeenNthCalledWith(4, 'quit_application');
  });

  it('超过阈值后把拖拽交给当前原生窗口', async () => {
    const startDragging = vi.fn(async () => undefined);
    await expect(
      startStandalonePetDrag({
        __TAURI__: { window: { getCurrentWindow: () => ({ startDragging }) } },
      }),
    ).resolves.toBe(true);
    expect(startDragging).toHaveBeenCalledOnce();
  });
});
