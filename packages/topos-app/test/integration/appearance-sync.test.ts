import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DESKTOP_PET } from '@topos/plugin-desktop-pet/browser';
import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import type { SkinManifest } from '@/shared/theme/skin.js';
import { applyThemeTokens } from '@/shared/theme/theme-tokens.js';

import { initialState, reduceApp } from '@/app/composition/app-state.js';
import {
  adoptAppearance,
  pullAppearance,
  pushAppearance,
} from '@/features/preferences/data/appearance-sync.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createAppearanceFakeHost } from '../fake-host.js';

describe('从宿主灌回外观', () => {
  it('不把宿主遗留外观里的越界数值消费为有效桌宠缩放', async () => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) =>
      method === 'desktop.settings' ? { appearance: { petScale: 4.01 } } : original(method, params);
    let state = initialState();

    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.petScale).toBe(1);
  });

  it('不把宿主返回的视频动作包误接成图集宠物', async () => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    const actions = [
      'idle',
      'run-right',
      'run-left',
      'wave',
      'jump',
      'failed',
      'waiting',
      'working',
      'review',
    ].map((id, row) => ({
      id,
      row,
      src: `data:video/webm;base64,${String(row)}`,
      poster: 'data:image/webp;base64,AA==',
    }));
    host.call = async (method, params) => {
      if (method === 'plugin.call' && params?.method === 'desktop-pet.pets.list') {
        return [
          {
            id: 'video-pet',
            name: '视频宠物',
            description: '使用独立视频动作。',
            spritesheet: 'data:image/webp;base64,AA==',
            origin: 'user',
            columns: 8,
            rows: 11,
            cellWidth: 192,
            cellHeight: 208,
            motion: { renderer: 'topos-video', actions },
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();

    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.pets).toEqual([]);
  });

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝宿主返回的遗留宠物版本字段 %s',
    async (field) => {
      const host = createAppearanceFakeHost();
      const original = host.call.bind(host);
      host.call = async (method, params) =>
        method === 'plugin.call' && params?.method === 'desktop-pet.pets.list'
          ? [{ ...DEFAULT_DESKTOP_PET, origin: 'user', [field]: 2 }]
          : original(method, params);
      let state = initialState();

      await pullAppearance(host, (action) => {
        state = reduceApp(state, action);
      });

      expect(state.pets).toEqual([]);
    },
  );

  it('拒绝宿主返回的动作项版本字段', async () => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) =>
      method === 'plugin.call' && params?.method === 'desktop-pet.pets.list'
        ? [
            {
              ...DEFAULT_DESKTOP_PET,
              origin: 'user',
              motion: {
                ...DEFAULT_DESKTOP_PET.motion,
                actions: DEFAULT_DESKTOP_PET.motion.actions.map((action, index) =>
                  index === 0 ? { ...action, schemaVersion: 2 } : action,
                ),
              },
            },
          ]
        : original(method, params);
    let state = initialState();

    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });

    expect(state.pets).toEqual([]);
  });

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝宿主把版本字段 %s 藏进宠物、动作清单或动作项元数据',
    async (field) => {
      const host = createAppearanceFakeHost();
      const original = host.call.bind(host);
      const pet = { ...DEFAULT_DESKTOP_PET, origin: 'user' as const };
      host.call = async (method, params) =>
        method === 'plugin.call' && params?.method === 'desktop-pet.pets.list'
          ? [
              { ...pet, metadata: { [field]: 2 } },
              { ...pet, motion: { ...pet.motion, metadata: { [field]: 2 } } },
              {
                ...pet,
                motion: {
                  ...pet.motion,
                  actions: pet.motion.actions.map((action, index) =>
                    index === 0 ? { ...action, metadata: { [field]: 2 } } : action,
                  ),
                },
              },
            ]
          : original(method, params);
      let state = initialState();

      await pullAppearance(host, (action) => {
        state = reduceApp(state, action);
      });

      expect(state.pets).toEqual([]);
    },
  );

  it('desktop.settings 里的发送快捷键会灌回输入框设置', async () => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { composerSendShortcut: 'enter' };
      }
      if (method === 'appearance.theme-packs') {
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { composerSendShortcut: 'enter' };
      }
      if (method === 'appearance.theme-packs') {
        throw new Error('主题清单暂时不可用');
      }
      return original(method, params);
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
    const host = createAppearanceFakeHost();
    let resolveSettings: (value: unknown) => void = () => undefined;
    const settings = new Promise<unknown>((resolve) => {
      resolveSettings = resolve;
    });
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return settings;
      }
      return original(method, params);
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return {
          appearance: { scheme: 'dark', skinId: 'user-aa', typeSize: 12 },
        };
      }
      if (method === 'appearance.theme-packs') {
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'appearance.theme-packs') {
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'appearance.theme-packs') {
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'appearance.theme-packs') {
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'appearance.theme-packs') {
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

/**
 * **壁纸叠加那三格从盘上读回来。**
 *
 * 与构图同一条规矩：**逐项挑，坏的一项当没给**——一个填错的遮罩颜色让整套主题不显示，
 * 比让那一格落回缺省坏得多。
 *
 * **值合不合规仍旧不在这里判**（越界、写法）：那是宿主与插件那一层的事
 *（`heroCompositionProblem`），在这里再写一遍就是同一件事两份实现然后漂移。
 * 这里只答「是不是那个类型」，外加一道**「这一层不许炸」**——遮罩颜色下游要进
 * `hexToChannel`，认不出的写法当场抛，而调它的那条 effect 上一个 `try/catch` 都没有。
 */
describe('把壁纸叠加从盘上读回来', () => {
  async function pulled(heroComposition: unknown): Promise<Record<string, unknown> | undefined> {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'appearance.theme-packs') {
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
            heroComposition,
          },
        ];
      }
      return original(method, params);
    };
    let state = initialState();
    await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });
    return state.skin.heroComposition as Record<string, unknown> | undefined;
  }

  it('三格与焦点一起读回来', async () => {
    await expect(
      pulled({ focusX: 0.14, maskColor: '#112233', maskOpacity: 0.3, panelOpacity: 0.8 }),
    ).resolves.toEqual({
      focusX: 0.14,
      maskColor: '#112233',
      maskOpacity: 0.3,
      panelOpacity: 0.8,
    });
  });

  /**
   * **认不出写法的遮罩颜色当没给。** 判据用的是 `isChannelHex`——与 `hexToChannel`
   * 同一条正则，不在这里另抄一份；写成两份的话，某天放宽了一侧，另一侧会在
   * 「问过说行」之后照样抛，而炸掉的是整棵渲染树。
   */
  it('认不出写法的遮罩颜色当没给，其余几格照收', async () => {
    await expect(pulled({ maskColor: 'rgb(1, 2, 3)', maskOpacity: 0.3 })).resolves.toEqual({
      maskOpacity: 0.3,
    });
    await expect(pulled({ maskColor: '#11223344', panelOpacity: 0.8 })).resolves.toEqual({
      panelOpacity: 0.8,
    });
  });

  it('不是数的浓度当没给，NaN 也一样', async () => {
    await expect(
      pulled({ maskOpacity: '0.3', panelOpacity: Number.NaN, focusY: 0.4 }),
    ).resolves.toEqual({ focusY: 0.4 });
  });

  /**
   * **越界这一档在这里照收**，与焦点那一格逐字同一条理由：越界由宿主与插件那一层拒，
   * 这里再判一遍就是同一件事两份实现然后漂移。收下来之后由 `resolveOverlay` 逐格降级
   * （那一层守的是「这一层不许炸」，不是校验）。
   */
  it('越界的浓度在这一层照收——判越界的是宿主那一侧，不在这里重写一份', async () => {
    await expect(pulled({ maskOpacity: 1.4 })).resolves.toEqual({ maskOpacity: 1.4 });
  });
});

describe('把外观推回宿主', () => {
  it('只写平台外观状态，主题包持久化由提供方自己的界面负责', async () => {
    const host = createAppearanceFakeHost();
    await pushAppearance(host, {
      ...DEFAULT_APPEARANCE,
      scheme: 'dark',
      petVisible: true,
      selectedPetId: 'mai-senpai',
      petScale: 1,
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
    });
    expect(host.calls.filter((entry) => entry.method === 'desktop.remember-appearance')).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ skinId: 'user-aa' }) }),
    ]);
  });
});

/**
 * **模型改完排版，屏幕要当场变。**
 *
 * 这条路是提供方写盘 → 宿主播 `appearance` → 界面 `adoptAppearance`。
 * 它此前只把皮肤与明暗派发下去，排版那几格一律丢掉——盘上记住了、广播也收到了，
 * 而屏幕纹丝不动，要等下一次冷启动才跟上。插件那一侧的注释把这条广播称作
 * 「界面当场跟着变的唯一出口」，它当时只兑现了一半。
 */
describe('宿主推送的外观', () => {
  function hostWith(appearance: Record<string, unknown>) {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance };
      }
      if (method === 'appearance.theme-packs') {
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
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark', skinId: 'user-aa' } };
      }
      if (method === 'appearance.theme-packs') {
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

/**
 * **必填那四个色：认不出写法的整套主题不显示，而不是「当没给」。**
 *
 * 与色调、构图那几组**刻意不是同一种处置**。那几格是可选的，有明确的降级——丢掉
 * 一格，界面落回缺省，用户看到的是一套少了点缀的主题。`accent` / `secondary` /
 * `surface` / `text` 没有可落回的缺省：它们是 `skinToChannels` 的全部输入，缺一个
 * 就什么都算不出。所以这里只有一种诚实的结果——这一套读不出来，不进清单。
 *
 * **`accentAlt` 走另一种**：它本来就是可选的，`skinToChannels` 对它明写着「没给就
 * 退回主色」，那是一条真实存在的降级。
 *
 * **面板色比其余几个宽一档**：`parseSurface` 六位之外还收八位（末两位是 alpha），
 * 其余三个只收六位。判据与解析共用一份（`isSurfaceHex` / `isChannelHex`），不在
 * 这一侧另抄一条会漂移的正则。
 *
 * **这一组的皮肤都带壁纸，这是必需的**：`applyAppearance` 对不带壁纸的皮肤走
 * `clearChannels` 提前返回，根本到不了 `skinToChannels`——用 `hero: null` 的话
 * 「不抛」那几条断言全是空的。
 */
describe('必填色的写法', () => {
  const GOOD = {
    accent: '#E0B458',
    secondary: '#7A86D8',
    surface: '#171A2E',
    text: '#F0E6C8',
  };

  function rowOf(id: string, colors: Record<string, unknown>): Record<string, unknown> {
    return {
      schemaVersion: 1,
      id,
      name: `主题 ${id}`,
      origin: 'user',
      appearance: 'dark',
      hero: 'data:image/png;base64,aa',
      colors,
    };
  }

  async function listOf(rows: readonly Record<string, unknown>[]): Promise<{
    readonly listed: readonly string[];
    readonly skins: readonly SkinManifest[];
  }> {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        return { appearance: { scheme: 'dark' } };
      }
      if (method === 'appearance.theme-packs') {
        return rows;
      }
      return original(method, params);
    };
    let state = initialState();
    const result = await pullAppearance(host, (action) => {
      state = reduceApp(state, action);
    });
    return { listed: result.listed, skins: state.skins };
  }

  it('四个色写法都认得出时照常进清单', async () => {
    const { listed } = await listOf([rowOf('user-aa', GOOD)]);

    expect(listed).toEqual(['user-aa']);
  });

  it.each([
    ['accent', 'rebeccapurple'],
    ['secondary', '#7A6'],
    ['surface', 'rgba(23, 26, 46, 0.8)'],
    ['text', '#F0E6C8FF'],
  ])('%s 写法认不出时整套主题不进清单', async (key, bad) => {
    const { listed } = await listOf([rowOf('user-aa', { ...GOOD, [key]: bad })]);

    expect(listed).toEqual([]);
  });

  /**
   * **面板色收八位**，这一条防的是这道过滤把带透明度的面板色一起误杀——本分支刚给
   * 它放开的正是这一档。上一条 `it.each` 里 `text` 同样写成八位却被挡在外面，两条
   * 合起来钉住「宽的只有面板色这一格」。
   */
  it('面板色的八位带透明度写法照常进清单，且落色板不抛', async () => {
    const { listed, skins } = await listOf([rowOf('user-aa', { ...GOOD, surface: '#171A2ECC' })]);
    const root = document.createElement('html');

    expect(listed).toEqual(['user-aa']);
    expect(() => {
      applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: skins[0] as SkinManifest });
    }).not.toThrow();
  });

  /**
   * 这一条才是这道判定存在的理由，而且**它不是空断言**：坏的那一套今天进得了清单，
   * 落色板时 `skinToChannels` → `parseHex` 当场抛，而调它的 effect 没有 try/catch。
   * 一张坏主题炸掉的不是它自己，是整棵渲染树。
   */
  it('清单里混着一套坏的：坏的被丢，好的照常，逐套落色板都不抛', async () => {
    const { listed, skins } = await listOf([
      rowOf('user-bad', { ...GOOD, accent: 'rebeccapurple' }),
      rowOf('user-ok', GOOD),
    ]);
    const root = document.createElement('html');

    expect(listed).toEqual(['user-ok']);
    for (const skin of skins) {
      expect(() => {
        applyAppearance(root, { ...DEFAULT_APPEARANCE, skin });
      }, skin.id).not.toThrow();
    }
  });

  it('accentAlt 写法认不出时当没给，整套主题照常进清单且落色板不抛', async () => {
    const { listed, skins } = await listOf([rowOf('user-aa', { ...GOOD, accentAlt: '#7A6' })]);
    const root = document.createElement('html');

    expect(listed).toEqual(['user-aa']);
    expect(skins[0]?.colors.accentAlt).toBeUndefined();
    expect(() => {
      applyAppearance(root, { ...DEFAULT_APPEARANCE, skin: skins[0] as SkinManifest });
    }).not.toThrow();
  });

  it('accentAlt 写法认得出时原样留着', async () => {
    const { skins } = await listOf([rowOf('user-aa', { ...GOOD, accentAlt: '#7A86D8' })]);

    expect(skins[0]?.colors.accentAlt).toBe('#7A86D8');
  });
});

/*
 * **两次读盘同时发出去。** 设置与皮肤清单互不依赖；串着等的话，启动时外观要多等一个
 * 往返才落地。设置先回来时照常先把发送快捷键落地，不等皮肤清单。
 */
describe('读盘并发', () => {
  it.each(['pullAppearance', 'adoptAppearance'] as const)(
    '%s 在设置还没答回时就已经去问皮肤清单',
    async (name) => {
      const asked: string[] = [];
      let answerSettings = (_value: unknown): void => undefined;
      const bridge = {
        call: (method: string) => {
          asked.push(method);
          if (method === 'desktop.settings') {
            return new Promise((resolve) => {
              answerSettings = resolve;
            });
          }
          if (method === 'plugin.list') {
            return Promise.resolve([
              { id: 'fixture.desktop-pet', controls: ['desktop-pet.pets.list'] },
            ]);
          }
          return Promise.resolve([]);
        },
      } as unknown as HostBridge;
      const sync = await import('@/features/preferences/data/appearance-sync.js');
      const done = sync[name](bridge, () => undefined);
      await vi.waitFor(() => {
        expect(asked).toContain('plugin.call');
      });
      expect([...asked].sort()).toEqual([
        'appearance.theme-packs',
        'desktop.settings',
        'plugin.call',
        'plugin.list',
      ]);
      answerSettings({});
      await done;
    },
  );
});
