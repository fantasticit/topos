import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';

import { initialState, reduceApp } from '@/app/composition/app-state.js';
import {
  adoptAppearance,
  pullAppearance,
  pushAppearance,
} from '@/features/preferences/data/appearance-sync.js';
import { createFakeHost } from '../fake-host.js';

describe('从宿主灌回外观', () => {
  it('desktop.settings 里的发送快捷键会灌回输入框设置', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { composerSendShortcut: 'enter' };
      }
      if (method === 'desktop.skin.list') {
        return [];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.composerSendShortcut).toBe('enter');
  });

  it('皮肤清单读取失败也不阻断已经读到的发送快捷键', async () => {
    const host = createFakeHost();
    host.call = async (method) => {
      if (method === 'desktop.settings') {
        return { composerSendShortcut: 'enter' };
      }
      throw new Error('主题清单暂时不可用');
    };
    let state = initialState();

    await expect(
      pullAppearance(host, (action) => {
        state = reduceApp(state, action);
      }),
    ).rejects.toThrow('主题清单暂时不可用');

    expect(state.composerSendShortcut).toBe('enter');
  });

  it('用户先切换时，晚到的启动配置不会覆盖当前选择', async () => {
    const host = createFakeHost();
    let resolveSettings: (value: unknown) => void = () => undefined;
    const settings = new Promise<unknown>((resolve) => {
      resolveSettings = resolve;
    });
    host.call = async (method) => {
      if (method === 'desktop.settings') {
        return settings;
      }
      return [];
    };
    let state = initialState();
    const pulling = pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });
    state = reduceApp(state, { type: 'composer-send-shortcut', shortcut: 'enter' });
    resolveSettings({ composerSendShortcut: 'modifier-enter' });

    await pulling;

    expect(state.composerSendShortcut).toBe('enter');
  });

  it('desktop.settings 里的皮肤标识会变成当前皮肤', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return {
          appearance: { scheme: 'dark', skinId: 'user-aa', typeSize: 12 },
        };
      }
      if (method === 'desktop.skin.list') {
        return [
          {
            schemaVersion: 1,
            id: 'user-aa',
            name: '我的主题',
            origin: 'user',
            appearance: 'dark',
            hero: 'data:image/png;base64,aa',
            colors: {
              accent: '#E0B458',
              secondary: '#7A86D8',
              surface: '#171A2E',
              text: '#F0E6C8',
            },
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });
    expect([state.skin.id, state.scheme, state.typeSize]).toEqual(['user-aa', 'dark', 12]);
  });

  it('色板上的第二强调色过得了这条 RPC——挑字段的那一手漏一项，通道就到不了界面', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'desktop.skin.list') {
        return [
          {
            schemaVersion: 1,
            id: 'user-aa',
            name: '我的主题',
            origin: 'user',
            appearance: 'dark',
            hero: null,
            colors: {
              accent: '#E0B458',
              accentAlt: '#FF4D4F',
              secondary: '#7A86D8',
              surface: '#171A2E',
              text: '#F0E6C8',
            },
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.skin.colors.accentAlt).toBe('#FF4D4F');
  });

  it('壁纸构图过得了这条 RPC——挑字段的那一手漏一项，通道就到不了界面', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'desktop.skin.list') {
        return [
          {
            schemaVersion: 1,
            id: 'user-aa',
            name: '我的主题',
            origin: 'user',
            appearance: 'dark',
            hero: 'data:image/png;base64,aa',
            colors: {
              accent: '#E0B458',
              secondary: '#7A86D8',
              surface: '#171A2E',
              text: '#F0E6C8',
            },
            heroComposition: { focusX: 0.14, focusY: 0.46, safeArea: 'left' },
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.skin.heroComposition).toEqual({ focusX: 0.14, focusY: 0.46, safeArea: 'left' });
  });

  it('构图里坏掉的一项当没给，而不是让整套主题不显示', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'desktop.skin.list') {
        return [
          {
            schemaVersion: 1,
            id: 'user-aa',
            name: '我的主题',
            origin: 'user',
            appearance: 'dark',
            hero: 'data:image/png;base64,aa',
            colors: {
              accent: '#E0B458',
              secondary: '#7A86D8',
              surface: '#171A2E',
              text: '#F0E6C8',
            },
            heroComposition: { focusX: '0.14', focusY: 0.46, safeArea: 'right', extra: 1 },
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.skin.id).toBe('user-aa');
    expect(state.skin.heroComposition).toEqual({ focusY: 0.46 });
  });

  /**
   * **`NaN` 过得了 `typeof`，却不是一个「越界的值」**：它会让整条
   * `background-position` 当场作废，而 CSS 不报错——现象是壁纸跳回左上角。
   * 越界那一档不在这里判（那是宿主与插件那一层的事），这一条判的是「进不进得了那条 calc」。
   */
  it('NaN 当没给——它过得了 typeof，却会让整条 background-position 作废', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'desktop.skin.list') {
        return [
          {
            schemaVersion: 1,
            id: 'user-aa',
            name: '我的主题',
            origin: 'user',
            appearance: 'dark',
            hero: 'data:image/png;base64,aa',
            colors: {
              accent: '#E0B458',
              secondary: '#7A86D8',
              surface: '#171A2E',
              text: '#F0E6C8',
            },
            heroComposition: { focusX: Number.NaN, focusY: 0.46 },
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.skin.heroComposition).toEqual({ focusY: 0.46 });
  });
});

describe('把外观推回宿主', () => {
  it('用户皮肤先 save，成功之后才 remember；save 失败不得改 skinId', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.skin.save') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        throw new Error('图太大');
      }
      return original(method, params);
    };

    await expect(
      pushAppearance(host, {
        ...DEFAULT_APPEARANCE,
        scheme: 'dark',
        font: 'system-ui',
        typeSize: 15,
        skin: {
          schemaVersion: 1,
          id: 'user-aa',
          name: '我的主题',
          origin: 'user',
          appearance: 'dark',
          hero: 'data:image/png;base64,aa',
          colors: {
            accent: '#E0B458',
            secondary: '#7A86D8',
            surface: '#171A2E',
            text: '#F0E6C8',
          },
        },
      }),
    ).rejects.toThrow('图太大');
    expect(host.calls.filter((entry) => entry.method === 'desktop.remember-appearance')).toEqual(
      [],
    );
  });
});

/**
 * **模型改完排版，屏幕要当场变。**
 *
 * 这条路是 `theme_typography` → 宿主写盘 → 宿主播 `appearance` → 界面 `adoptAppearance`。
 * 它此前只把皮肤与明暗派发下去，排版那几格一律丢掉——盘上记住了、广播也收到了，
 * 而屏幕纹丝不动，要等下一次冷启动才跟上。插件那一侧的注释把这条广播称作
 * 「界面当场跟着变的唯一出口」，它当时只兑现了一半。
 */
describe('宿主推送的外观', () => {
  function hostWith(appearance: Record<string, unknown>) {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance };
      }
      if (method === 'desktop.skin.list') {
        return [];
      }
      return original(method, params);
    };
    return host;
  }

  it('模型改过的排版当场落到界面状态上，不必等重启', async () => {
    const host = hostWith({
      font: 'Inter, system-ui, sans-serif',
      typeSize: 18,
      monoFont: 'Fira Code, monospace',
      codeSize: 15,
      motion: 'reduce',
      fontSmoothing: false,
    });
    let state = initialState();

    await adoptAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect([
      state.font,
      state.typeSize,
      state.monoFont,
      state.codeSize,
      state.motion,
      state.fontSmoothing,
    ]).toEqual(['Inter, system-ui, sans-serif', 18, 'Fira Code, monospace', 15, 'reduce', false]);
  });

  /** 只改了一格的推送不该把其余几格连坐回缺省——盘上那份本来就是合并写的。 */
  it('推送里缺席的那几格原样留着', async () => {
    let state = reduceApp(initialState(), {
      type: 'appearance',
      appearance: { typeSize: 20, motion: 'reduce' },
    });
    const host = hostWith({ codeSize: 16 });

    await adoptAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect([state.codeSize, state.typeSize, state.motion]).toEqual([16, 20, 'reduce']);
  });
});
