import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import type { SkinManifest } from '@/shared/theme/skin.js';
import { applyThemeTokens } from '@/shared/theme/theme-tokens.js';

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
   * **`NaN` 过得了 `typeof`，却不是一个「越界的值」**：实测两个引擎，
   * `calc(NaN * 100%)` 算出来是 `0%`——声明不作废，但焦点无声地落到了边上。
   * 越界那一档不在这里判（那是宿主与插件那一层的事），这一条判的是「进不进得了那条 calc」。
   */
  it('NaN 当没给——它过得了 typeof，却会让焦点无声地落到边上', async () => {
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

/**
 * **色调那一格：界面这一层守的不是「值合不合规」，是「这一层不许炸」。**
 *
 * `asExtras` 对色调只问 `typeof === 'string'`，而这几个值下游会一路走到
 * `hexToChannel` → `parseHex`，认不出就 **`throw`**；调这一条的 `applyThemeTokens`
 * 由 `use-workspace-appearance.ts` 的 effect 无保护地调起，一格颜色写错就炸掉整棵
 * 渲染树。
 *
 * 这与 `asExtras` 自己写着的「值本身不在这里校验」并不冲突：越界、分号、写错的
 * 字号那些仍旧归宿主与插件判，这里判的是**进不进得了那个会抛的函数**——与 `NaN`
 * 那一条同类。今天宿主两侧都做了归一，所以不会出事；而同一个注释里已经写明，
 * 界面这一层不该建立在「上游一定校验过」之上。
 */
describe('色调写法认不出的那一格当没给', () => {
  async function skinWith(tones: Record<string, unknown>): Promise<SkinManifest> {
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
              secondary: '#7A86D8',
              surface: '#171A2E',
              text: '#F0E6C8',
            },
            tones,
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });
    return state.skin;
  }

  it('三位缩写、带透明度的八位、关键字、多余空白都当没给，好的那几格照常', async () => {
    const skin = await skinWith({
      blue: '#1B6FE0',
      violet: '#7A6',
      teal: '#11AABBCC',
      amber: 'rebeccapurple',
      green: ' #2E8B57 ',
      rose: '#12G456',
    });

    expect(skin.id).toBe('user-aa');
    expect(skin.tones).toEqual({ blue: '#1B6FE0' });
  });

  it('整张色调表全不合写法时，这一格当没给而不是留个空表', async () => {
    const skin = await skinWith({ blue: 'rebeccapurple', violet: '#7A6' });

    expect(skin.tones).toBeUndefined();
  });

  /**
   * 这一条才是这道过滤存在的理由：`applyThemeTokens` 认不出写法就抛，而调它的那个
   * effect 没有 try/catch——不拦在这里，一格颜色写错就是整棵树白屏。
   *
   * **坏值特意取三位缩写与带 alpha 的八位**，不取 `rebeccapurple` 那种一眼不像的：
   * 真正会被人写出来的是前两种，而一道只认得「开不开头带井号」的过滤拦得住后者、
   * 拦不住前者——断言得落在分得开这两档的地方。
   */
  it('近似写法进来之后，落 token 这一步不抛', async () => {
    const skin = await skinWith({ blue: '#1B6FE0', violet: '#7A6', teal: '#11AABBCC' });
    const root = document.createElement('html');

    expect(() => {
      applyThemeTokens(root, skin, DEFAULT_APPEARANCE);
    }).not.toThrow();
  });
});
