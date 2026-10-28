import {
  appearanceCommitQueueOf,
  appearanceSurfacePortOf,
} from '@/app/composition/appearance-surface-port.js';
import { reduceApp, type AppAction, type AppState } from '@/app/composition/app-state.js';
import { connectNativeMaterial } from '@/platform/desktop/native-material.js';
import { NATIVE_SKIN, NATIVE_STYLES } from '@/shared/theme/skin.js';
import { describe, expect, it, vi } from 'vitest';

const USER_THEME = {
  schemaVersion: 1,
  id: 'user-one',
  name: '用户主题',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: {
    accent: '#336699',
    secondary: '#667788',
    surface: '#101820',
    text: '#F0F4F8',
  },
} as const;

const persist = vi.fn(async () => undefined);

function stateOf(): AppState {
  return {
    scheme: 'light',
    font: 'sans-serif',
    typeSize: 14,
    monoFont: 'monospace',
    codeSize: 13,
    motion: 'system',
    fontSmoothing: true,
    reduceTransparency: false,
    skin: NATIVE_SKIN,
    skins: [USER_THEME],
  } as unknown as AppState;
}

describe('通用外观 surface 端口', () => {
  it('只投影结构化外观状态，不暴露 App store', async () => {
    const port = appearanceSurfacePortOf(stateOf(), vi.fn(), persist);

    await expect(port.tokens()).resolves.toEqual({
      translucencyAvailable: false,
      appearance: {
        scheme: 'light',
        schemePreference: 'light',
        font: 'sans-serif',
        typeSize: 14,
        monoFont: 'monospace',
        codeSize: 13,
        motion: 'system',
        fontSmoothing: true,
        reduceTransparency: false,
        themeId: 'native',
      },
      themePacks: [...NATIVE_STYLES, USER_THEME],
    });
  });

  it('只在原生壳确认材质可用时向设置页开放透明度控制', async () => {
    document.documentElement.dataset.translucency = 'native';
    try {
      const port = appearanceSurfacePortOf(stateOf(), vi.fn(), persist);
      await expect(port.tokens()).resolves.toMatchObject({ translucencyAvailable: true });
    } finally {
      delete document.documentElement.dataset.translucency;
    }
  });

  it('设置页早于材质查询完成时等待真实能力结果', async () => {
    let confirm!: (available: boolean) => void;
    const status = new Promise<boolean>((resolve) => {
      confirm = resolve;
    });
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: (command: string) =>
        command === 'native_material_status' ? status : Promise.resolve(undefined),
    };
    const disconnect = connectNativeMaterial(window);
    try {
      const result = appearanceSurfacePortOf(stateOf(), vi.fn(), persist).tokens();
      expect(result).toBeInstanceOf(Promise);
      confirm(true);
      await expect(result).resolves.toMatchObject({ translucencyAvailable: true });
    } finally {
      disconnect();
      delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it('原生材质查询一直不返回时设置页可降级完成读取', async () => {
    vi.useFakeTimers();
    let confirm!: (available: boolean) => void;
    const status = new Promise<boolean>((resolve) => {
      confirm = resolve;
    });
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: (command: string) =>
        command === 'native_material_status' ? status : Promise.resolve(undefined),
    };
    const disconnect = connectNativeMaterial(window);
    try {
      const result = appearanceSurfacePortOf(stateOf(), vi.fn(), persist).tokens();
      expect(document.documentElement.dataset.translucency).toBe('pending');
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(result).resolves.toMatchObject({ translucencyAvailable: false });
      expect(document.documentElement.dataset.translucency).toBe('none');
      confirm(true);
      await Promise.resolve();
      expect(document.documentElement.dataset.translucency).toBe('none');
    } finally {
      disconnect();
      delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      vi.useRealTimers();
    }
  });

  it('安装前校验主题包，并以平台动作交给 reducer', async () => {
    const dispatch = vi.fn<(action: AppAction) => void>();
    const port = appearanceSurfacePortOf(stateOf(), dispatch, persist);

    await expect(port.installThemePack(USER_THEME)).resolves.toEqual({
      accepted: true,
      themeId: 'user-one',
    });
    expect(dispatch).toHaveBeenCalledWith({ type: 'skin', skin: USER_THEME });
    await expect(port.installThemePack({ id: 'broken' })).rejects.toThrow('主题包');
  });

  it('提交外观只派发已知平台字段，忽略未知字段', async () => {
    const dispatch = vi.fn<(action: AppAction) => void>();
    const save = vi.fn(
      async (_snapshot: { readonly scheme: 'light' | 'dark'; readonly typeSize: number }) => {
        expect(dispatch).not.toHaveBeenCalled();
      },
    );
    const port = appearanceSurfacePortOf(stateOf(), dispatch, save);

    await port.applyTheme({
      scheme: 'dark',
      themeId: 'user-one',
      typeSize: 16,
      unknown: 'ignored',
    });

    expect(
      dispatch.mock.calls
        .map(([action]) => action)
        .filter((action) => action.type !== 'appearance-commit'),
    ).toEqual([
      { type: 'skin', skin: USER_THEME },
      { type: 'scheme', scheme: 'dark' },
      { type: 'appearance', appearance: { typeSize: 16 } },
    ]);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ scheme: 'dark', skin: USER_THEME, typeSize: 16 }),
    );
  });

  it('预览只临时绘制结构化主题包，清除时恢复已提交状态', async () => {
    const dispatch = vi.fn<(action: AppAction) => void>();
    const paint = vi.fn();
    const state = stateOf();
    const port = appearanceSurfacePortOf(state, dispatch, persist, paint);

    await port.previewThemePack(USER_THEME);
    expect(paint).toHaveBeenLastCalledWith(
      {
        font: state.font,
        typeSize: state.typeSize,
        monoFont: state.monoFont,
        codeSize: state.codeSize,
        motion: state.motion,
        fontSmoothing: state.fontSmoothing,
        reduceTransparency: false,
        skin: USER_THEME,
      },
      'light',
      'light',
    );
    expect(dispatch).not.toHaveBeenCalled();

    await port.clearPreview();
    expect(paint).toHaveBeenLastCalledWith(
      {
        font: state.font,
        typeSize: state.typeSize,
        monoFont: state.monoFont,
        codeSize: state.codeSize,
        motion: state.motion,
        fontSmoothing: state.fontSmoothing,
        reduceTransparency: false,
        skin: state.skin,
      },
      'light',
      'light',
    );
    expect(dispatch).not.toHaveBeenCalled();
    await expect(port.previewThemePack({ id: 'broken' })).rejects.toThrow('主题包');
  });

  it('跟随系统时预览和清除均保留原生窗口的主题来源', async () => {
    const paint = vi.fn();
    const state = { ...stateOf(), scheme: 'dark' as const, schemePreference: 'system' as const };
    const port = appearanceSurfacePortOf(state, vi.fn(), persist, paint);

    await port.previewThemePack(USER_THEME);
    await port.clearPreview();

    expect(paint.mock.calls.map((call) => call[2])).toEqual(['system', 'system']);
  });

  it('用户主题下提交跟随系统时，最终状态仍由系统明暗解析', async () => {
    let current: AppState = {
      ...stateOf(),
      scheme: 'light',
      schemePreference: 'light',
      systemScheme: 'dark',
    };
    const port = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      persist,
    );

    await port.applyTheme({ themeId: 'user-one', schemePreference: 'system', scheme: 'light' });

    expect([current.skin.id, current.schemePreference, current.scheme]).toEqual([
      'user-one',
      'system',
      'dark',
    ]);
  });

  it('安装用户主题后保留跟随系统偏好', async () => {
    let current: AppState = {
      ...stateOf(),
      schemePreference: 'system',
      systemScheme: 'light',
    };
    const port = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      persist,
    );

    await port.installThemePack(USER_THEME);

    expect([current.skin.id, current.schemePreference, current.scheme]).toEqual([
      'user-one',
      'system',
      'light',
    ]);
  });

  it('选择已有用户主题时保留跟随系统偏好并写入持久化快照', async () => {
    let current: AppState = {
      ...stateOf(),
      scheme: 'light',
      schemePreference: 'system',
      systemScheme: 'light',
    };
    const save = vi.fn(async () => undefined);
    const port = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      save,
    );

    await port.applyTheme({ themeId: 'user-one' });

    expect([current.skin.id, current.schemePreference, current.scheme]).toEqual([
      'user-one',
      'system',
      'light',
    ]);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ schemePreference: 'system', scheme: 'light' }),
    );
  });

  it('宿主持久化拒绝时不派发外观变更', async () => {
    const dispatch = vi.fn<(action: AppAction) => void>();
    const persist = vi.fn(async () => {
      throw new Error('write failed');
    });
    const port = appearanceSurfacePortOf(stateOf(), dispatch, persist);

    await expect(port.applyTheme({ scheme: 'dark' })).rejects.toThrow('write failed');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('连续提交按点击顺序写盘与派发，最终保留后一次选择', async () => {
    let releaseFirst!: () => void;
    let firstStarted!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let current = stateOf();
    const save = vi.fn(
      async (_snapshot: { readonly scheme: 'light' | 'dark'; readonly typeSize: number }) => {
        if (save.mock.calls.length === 1) {
          firstStarted();
          await blocked;
        }
      },
    );
    const queue = appearanceCommitQueueOf();
    const port = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      save,
      undefined,
      queue,
    );
    const first = port.applyTheme({ scheme: 'dark', typeSize: 16 });
    await started;
    const second = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      save,
      undefined,
      queue,
    ).applyTheme({ scheme: 'light' });
    try {
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      releaseFirst();
      await Promise.all([first, second]);
    }
    expect(save.mock.calls.map(([snapshot]) => snapshot.scheme)).toEqual(['dark', 'light']);
    expect(save.mock.calls.map(([snapshot]) => snapshot.typeSize)).toEqual([16, 16]);
    expect(current.scheme).toBe('light');
    expect(current.typeSize).toBe(16);
  });

  it('同一旧端口顺序提交时保留前一次写入的字段', async () => {
    const saved: { scheme: string; typeSize: number }[] = [];
    let current = stateOf();
    const port = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      async (snapshot) => {
        saved.push({ scheme: snapshot.scheme, typeSize: snapshot.typeSize });
      },
    );
    await port.applyTheme({ scheme: 'dark', typeSize: 16 });
    await port.applyTheme({ scheme: 'light' });
    expect(saved).toEqual([
      { scheme: 'dark', typeSize: 16 },
      { scheme: 'light', typeSize: 16 },
    ]);
    expect(current.typeSize).toBe(16);
  });

  it('无关状态先渲染而前次外观派发未渲染时仍保留已写盘字段', async () => {
    let current = stateOf();
    const pending: AppAction[] = [];
    const saved: { scheme: string; typeSize: number }[] = [];
    const queue = appearanceCommitQueueOf();
    const port = appearanceSurfacePortOf(
      current,
      (action) => pending.push(action),
      async (snapshot) => {
        saved.push({ scheme: snapshot.scheme, typeSize: snapshot.typeSize });
      },
      undefined,
      queue,
      () => current,
    );

    await port.applyTheme({ scheme: 'dark', typeSize: 16 });
    current = reduceApp(current, { type: 'route', route: 'plugins' });
    await port.applyTheme({ scheme: 'light' });
    for (const action of pending) {
      current = reduceApp(current, action);
    }

    expect(saved).toEqual([
      { scheme: 'dark', typeSize: 16 },
      { scheme: 'light', typeSize: 16 },
    ]);
    expect(current.typeSize).toBe(16);
  });

  it('前次提交已渲染后其他入口修改外观时不重放旧选择', async () => {
    let current = stateOf();
    const saved: { scheme: string; typeSize: number }[] = [];
    const port = appearanceSurfacePortOf(
      current,
      (action) => {
        current = reduceApp(current, action);
      },
      async (snapshot) => {
        saved.push({ scheme: snapshot.scheme, typeSize: snapshot.typeSize });
      },
      undefined,
      appearanceCommitQueueOf(),
      () => current,
    );

    await port.applyTheme({ scheme: 'dark' });
    current = reduceApp(current, { type: 'scheme', scheme: 'light' });
    await port.applyTheme({ typeSize: 16 });

    expect(saved).toEqual([
      { scheme: 'dark', typeSize: 14 },
      { scheme: 'light', typeSize: 16 },
    ]);
  });
});
