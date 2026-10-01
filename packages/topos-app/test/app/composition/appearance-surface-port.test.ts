import { appearanceSurfacePortOf } from '@/app/composition/appearance-surface-port.js';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { NATIVE_SKIN } from '@/shared/theme/skin.js';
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

function stateOf(): AppState {
  return {
    scheme: 'light',
    font: 'sans-serif',
    typeSize: 14,
    monoFont: 'monospace',
    codeSize: 13,
    motion: 'system',
    fontSmoothing: true,
    skin: NATIVE_SKIN,
    skins: [USER_THEME],
  } as unknown as AppState;
}

describe('通用外观 surface 端口', () => {
  it('只投影结构化外观状态，不暴露 App store', () => {
    const port = appearanceSurfacePortOf(stateOf(), vi.fn());

    expect(port.tokens()).toEqual({
      appearance: {
        scheme: 'light',
        font: 'sans-serif',
        typeSize: 14,
        monoFont: 'monospace',
        codeSize: 13,
        motion: 'system',
        fontSmoothing: true,
        themeId: 'native',
      },
      themePacks: [USER_THEME],
    });
  });

  it('安装前校验主题包，并以平台动作交给 reducer', async () => {
    const dispatch = vi.fn<(action: AppAction) => void>();
    const port = appearanceSurfacePortOf(stateOf(), dispatch);

    await expect(port.installThemePack(USER_THEME)).resolves.toEqual({
      accepted: true,
      themeId: 'user-one',
    });
    expect(dispatch).toHaveBeenCalledWith({ type: 'skin', skin: USER_THEME });
    await expect(port.installThemePack({ id: 'broken' })).rejects.toThrow('主题包');
  });

  it('应用主题只派发已知平台字段，忽略未知字段', async () => {
    const dispatch = vi.fn<(action: AppAction) => void>();
    const port = appearanceSurfacePortOf(stateOf(), dispatch);

    await port.applyTheme({
      scheme: 'dark',
      themeId: 'user-one',
      typeSize: 16,
      unknown: 'ignored',
    });

    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
      { type: 'scheme', scheme: 'dark' },
      { type: 'appearance', appearance: { typeSize: 16 } },
      { type: 'skin', skin: USER_THEME },
    ]);
  });
});
