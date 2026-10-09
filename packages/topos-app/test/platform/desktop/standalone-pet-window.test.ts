import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DESKTOP_PET } from '@topos/plugin-desktop-pet/browser';

import {
  connectStandalonePetVisibility,
  listenStandalonePetVisibilityRequests,
  readStandalonePetSnapshot,
  resizeStandalonePet,
  setStandalonePetVisible,
  showMainWindow,
  setStandalonePetHitRegion,
  setStandalonePetInputBusy,
  standalonePetWindowPort,
  writeStandalonePetSnapshot,
  type StandalonePetSnapshot,
} from '@/platform/desktop/standalone-pet-window.js';

const SNAPSHOT: StandalonePetSnapshot = {
  visible: true,
  selectedPetId: 'mai-senpai',
  petScale: 4,
  phase: 'running',
};

describe('独立桌宠窗口桥', () => {
  it('用稳定 JSON 在两个 WebView 之间恢复桌宠状态', () => {
    const stored = new Map<string, string>();
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    };
    writeStandalonePetSnapshot(storage, SNAPSHOT);
    expect(readStandalonePetSnapshot(storage)).toEqual(SNAPSHOT);
  });

  it('用户动作条带不写入 localStorage，避免超过 WebView 配额', () => {
    let serialized = '';
    writeStandalonePetSnapshot(
      {
        getItem: () => null,
        setItem: (_key, value) => {
          serialized = value;
        },
      },
      {
        ...SNAPSHOT,
        selectedPetId: 'user-pet',
        pet: {
          ...DEFAULT_DESKTOP_PET,
          id: 'user-pet',
          name: '用户宠物',
          description: '原生动作宠物',
          origin: 'user',
          spritesheet: `data:image/webp;base64,${'A'.repeat(1_000)}`,
          columns: 8,
          rows: 11,
          cellWidth: 192,
          cellHeight: 208,
        },
      },
    );
    expect(serialized).not.toContain('data:image');
    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it('恢复随应用分发的动画宠物快照', () => {
    const snapshot: StandalonePetSnapshot = {
      ...SNAPSHOT,
      selectedPetId: 'mai-senpai',
      pet: {
        ...DEFAULT_DESKTOP_PET,
        id: 'mai-senpai',
        name: '麻衣学姐',
        description: '内置动画宠物',
        origin: 'builtin',
        spritesheet: '/assets/mai-senpai.webp',
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    };
    const serialized = JSON.stringify(snapshot);

    expect(readStandalonePetSnapshot({ getItem: () => serialized })).toEqual(snapshot);
  });

  it('独立桌宠快照带着高清图集往返，窗口启动后不退回常规图集', () => {
    const snapshot: StandalonePetSnapshot = {
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: {
        ...DEFAULT_DESKTOP_PET,
        id: 'azure-muse',
        name: '蓝霜缪斯',
        description: '内置动画宠物',
        origin: 'builtin',
        spritesheet: '/assets/azure-muse.webp',
        hdSpritesheet: '/assets/hd/azure-muse.webp',
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    };
    const serialized = JSON.stringify(snapshot);

    expect(readStandalonePetSnapshot({ getItem: () => serialized })).toEqual(snapshot);
  });

  it('高清图集字段不是字符串时整只宠物作废', () => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: {
        ...DEFAULT_DESKTOP_PET,
        id: 'azure-muse',
        name: '蓝霜缪斯',
        description: '内置动画宠物',
        origin: 'builtin',
        spritesheet: '/assets/azure-muse.webp',
        hdSpritesheet: 42,
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it('独立桌宠快照带着主题光效素材往返', () => {
    const snapshot: StandalonePetSnapshot = {
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: {
        ...DEFAULT_DESKTOP_PET,
        id: 'azure-muse',
        name: '蓝霜缪斯',
        description: '内置动画宠物',
        origin: 'builtin',
        spritesheet: '/assets/azure-muse.webp',
        aura: {
          halo: '/assets/aura/azure-muse-halo.webp',
          particles: '/assets/aura/azure-muse-particles.webp',
        },
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    };
    const serialized = JSON.stringify(snapshot);

    expect(readStandalonePetSnapshot({ getItem: () => serialized })).toEqual(snapshot);
  });

  it('主题光效字段缺层或不是字符串时整只宠物作废', () => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: {
        id: 'azure-muse',
        name: '蓝霜缪斯',
        description: '内置动画宠物',
        origin: 'builtin',
        spritesheet: '/assets/azure-muse.webp',
        aura: { halo: '/assets/aura/azure-muse-halo.webp', particles: 7 },
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  const MOTION = {
    renderer: 'topos-webgl',
    cellWidth: 192,
    cellHeight: 208,
    pixelRatio: 3,
    actions: Array.from({ length: 9 }, (_, row) => ({
      id: [
        'idle',
        'run-right',
        'run-left',
        'wave',
        'jump',
        'failed',
        'waiting',
        'working',
        'review',
      ][row],
      row,
      strip: `/assets/pets/actions/azure-muse/row-${String(row)}.webp`,
      keyFrameCount: 6,
      textureFrameCount: 24,
      loopFrameCount: 24,
      onceFrameCount: 24,
      fps: 24,
      interpolate: true,
      blockedBlendFrames: [],
    })),
  };
  const nativePet = (motion: unknown) => ({
    id: 'azure-muse',
    name: '蓝霜缪斯',
    description: '内置动画宠物',
    origin: 'builtin',
    spritesheet: '/assets/azure-muse.webp',
    motion,
    columns: 8,
    rows: 11,
    cellWidth: 192,
    cellHeight: 208,
  });

  it('独立桌宠快照带着 Topos 动作清单往返', () => {
    const snapshot = {
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: {
        ...nativePet(MOTION),
      },
    };
    const serialized = JSON.stringify(snapshot);

    expect(readStandalonePetSnapshot({ getItem: () => serialized })).toEqual(snapshot);
  });

  it.each([
    ['宠物', { schemaVersion: 2 }],
    ['动作', { motion: { ...MOTION, spriteVersionNumber: 2 } }],
    [
      '动作项',
      {
        motion: {
          ...MOTION,
          actions: MOTION.actions.map((action, index) =>
            index === 0 ? { ...action, version: 2 } : action,
          ),
        },
      },
    ],
    [
      '视频片段',
      {
        video: {
          clips: { idle: { duration: 3, schemaVersion: 2 } },
          animations: { idle: ['idle'] },
        },
      },
    ],
    [
      '视频移动项',
      {
        video: {
          clips: { idle: { duration: 3 } },
          animations: { idle: ['idle'], moves: [{ clip: 'idle', version: 2 }] },
        },
      },
    ],
  ])('独立窗口拒绝带版本字段的%s快照', (_label, legacyFields) => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: { ...nativePet(MOTION), ...legacyFields },
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '独立窗口拒绝快照根部的遗留版本字段 %s',
    (field) => {
      const serialized = JSON.stringify({ ...SNAPSHOT, [field]: 2 });

      expect(readStandalonePetSnapshot({ getItem: () => serialized })).toEqual({
        visible: true,
        selectedPetId: 'mai-senpai',
        petScale: 1,
        phase: 'idle',
      });
    },
  );

  it('独立窗口拒绝非法内容帧率', () => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: {
        ...nativePet({
          ...MOTION,
          actions: MOTION.actions.map((action, row) =>
            row === 1 ? { ...action, fps: 7 } : action,
          ),
        }),
      },
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it('独立窗口拒绝伪造的渲染器，不把未知值交给 WebGL', () => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: nativePet({ ...MOTION, renderer: 'foreign-renderer' }),
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it.each([
    ['不是数组', '/assets/pets/actions/azure-muse/row-0.webp'],
    ['缺少动作', MOTION.actions.slice(0, 8)],
  ])('动作清单%s时整只宠物作废', (_label, actions) => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: nativePet({ ...MOTION, actions }),
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it.each([
    ['非整数', 1.5],
    ['零', 0],
    ['字符串', '12'],
  ])('动作纹理列数%s时整只宠物作废', (_label, textureColumns) => {
    const serialized = JSON.stringify({
      ...SNAPSHOT,
      selectedPetId: 'azure-muse',
      pet: nativePet({
        ...MOTION,
        actions: MOTION.actions.map((action, row) =>
          row === 1 ? { ...action, textureColumns } : action,
        ),
      }),
    });

    expect(readStandalonePetSnapshot({ getItem: () => serialized }).pet).toBeUndefined();
  });

  it('坏快照明确回落，不把任意对象交给渲染器', () => {
    expect(readStandalonePetSnapshot({ getItem: () => '{"visible":"yes"}' })).toEqual({
      visible: true,
      selectedPetId: 'mai-senpai',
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
    expect(invoke).toHaveBeenNthCalledWith(1, 'set_desktop_pet_visible', { visible: false });
    expect(invoke).toHaveBeenNthCalledWith(2, 'set_desktop_pet_scale', { scale: 4 });
    expect(invoke).toHaveBeenNthCalledWith(3, 'show_main_window');
  });

  it('窗口移动口读取窗口与工作区几何，逐帧移动整个窗口', async () => {
    const invoke = vi.fn(async (command: string) =>
      command === 'desktop_pet_geometry'
        ? {
            window: { x: 100, y: 200, width: 248, height: 292 },
            workArea: { x: 0, y: 25, width: 1440, height: 875 },
          }
        : undefined,
    );
    const port = standalonePetWindowPort({ __TAURI__: { core: { invoke } } });
    await expect(port.geometry()).resolves.toEqual({
      window: { x: 100, y: 200, width: 248, height: 292 },
      workArea: { x: 0, y: 25, width: 1440, height: 875 },
    });
    await expect(port.moveTo(120, 210)).resolves.toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('set_desktop_pet_position', { x: 120, y: 210 });
  });

  it('几何缺字段或原生侧不可用时返回空，舞台原地不动', async () => {
    const broken = standalonePetWindowPort({
      __TAURI__: { core: { invoke: async () => ({ window: { x: 1 } }) } },
    });
    await expect(broken.geometry()).resolves.toBeNull();
    await expect(standalonePetWindowPort({}).geometry()).resolves.toBeNull();
  });

  it('上报身体区与输入占用，供原生侧决定点击穿透', async () => {
    const invoke = vi.fn(async () => undefined);
    const globals = { __TAURI__: { core: { invoke } } };
    await setStandalonePetHitRegion(globals, { x: 40, y: 18, width: 116, height: 192 });
    expect(invoke).toHaveBeenLastCalledWith('set_desktop_pet_hit_region', {
      x: 40,
      y: 18,
      width: 116,
      height: 192,
    });
    await setStandalonePetInputBusy(globals, true);
    expect(invoke).toHaveBeenLastCalledWith('set_desktop_pet_input_busy', { busy: true });
  });

  it('接收壳层原生关闭事件，并在卸载时注销监听', async () => {
    const unlisten = vi.fn();
    const onVisibilityChange = vi.fn();
    let handler: ((event: { readonly payload: unknown }) => void) | undefined;
    const listen = vi.fn(
      async (_event: string, next: (event: { readonly payload: unknown }) => void) => {
        handler = next;
        return unlisten;
      },
    );

    const stop = await listenStandalonePetVisibilityRequests(
      { __TAURI__: { event: { listen } } },
      onVisibilityChange,
    );
    handler?.({ payload: false });
    handler?.({ payload: 'false' });
    stop();

    expect(listen).toHaveBeenCalledWith('desktop-pet-visibility-request', expect.any(Function));
    expect(onVisibilityChange).toHaveBeenCalledOnce();
    expect(onVisibilityChange).toHaveBeenCalledWith(false);
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it('监听注册前已经原生关闭时，从壳层当前状态补回关闭事实', async () => {
    const onVisibilityChange = vi.fn();
    const listen = vi.fn(async () => vi.fn());
    const invoke = vi.fn(async () => ({ initialized: true, visible: false }));

    await connectStandalonePetVisibility(
      { __TAURI__: { core: { invoke }, event: { listen } } },
      onVisibilityChange,
    );

    expect(listen).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledWith('desktop_pet_visibility_state');
    expect(onVisibilityChange).toHaveBeenCalledOnce();
    expect(onVisibilityChange).toHaveBeenCalledWith(false);
  });

  it('查询旧状态尚未返回时收到关闭事件，不让旧结果覆盖新事件', async () => {
    const onVisibilityChange = vi.fn();
    let handler: ((event: { readonly payload: unknown }) => void) | undefined;
    let resolveState:
      ((state: { readonly initialized: true; readonly visible: true }) => void) | undefined;
    const listen = vi.fn(
      async (_event: string, next: (event: { readonly payload: unknown }) => void) => {
        handler = next;
        return vi.fn();
      },
    );
    const invoke = vi.fn(
      () =>
        new Promise<{ readonly initialized: true; readonly visible: true }>((resolve) => {
          resolveState = resolve;
        }),
    );

    const connected = connectStandalonePetVisibility(
      { __TAURI__: { core: { invoke }, event: { listen } } },
      onVisibilityChange,
    );
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    handler?.({ payload: false });
    resolveState?.({ initialized: true, visible: true });
    await connected;

    expect(onVisibilityChange.mock.calls).toEqual([[false]]);
  });
});
