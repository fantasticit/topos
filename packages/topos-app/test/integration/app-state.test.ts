import { describe, expect, it } from 'vitest';

import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { themePackFixture } from '../fixtures/theme-pack.js';

describe('外观状态', () => {
  it('跟随系统只在该偏好下响应系统明暗，手动选择保持稳定', () => {
    const system = reduceApp(initialState(), { type: 'scheme-preference', preference: 'system' });
    const dark = reduceApp(system, { type: 'system-scheme', scheme: 'dark' });
    expect([dark.schemePreference, dark.scheme]).toEqual(['system', 'dark']);
    const manual = reduceApp(dark, { type: 'scheme-preference', preference: 'light' });
    const afterSystemChange = reduceApp(manual, { type: 'system-scheme', scheme: 'dark' });
    expect([afterSystemChange.schemePreference, afterSystemChange.scheme]).toEqual([
      'light',
      'light',
    ]);
  });

  it('宿主保存的跟随系统偏好不被旧版已解析明暗覆盖', () => {
    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [],
      appearance: { scheme: 'dark', schemePreference: 'system' },
    });
    expect(next.schemePreference).toBe('system');
    expect(next.scheme).toBe(next.systemScheme);
  });

  it('补丁只改给的字段，其余保持缺省', () => {
    const next = reduceApp(initialState(), {
      type: 'appearance',
      appearance: { font: 'Menlo, monospace', typeSize: 12 },
    });
    expect([next.font, next.typeSize, next.skin.id]).toEqual(['Menlo, monospace', 12, 'native']);
  });

  it('选用用户皮肤会记下并切到它的深浅', () => {
    const skin = themePackFixture('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: {
        accent: '#E0B458',
        secondary: '#7A86D8',
        surface: '#171A2E',
        text: '#F0E6C8',
      },
    });
    const next = reduceApp(initialState(), { type: 'skin', skin });
    expect([next.skin.id, next.scheme, next.skins.map((entry) => entry.id)]).toEqual([
      skin.id,
      'dark',
      [skin.id],
    ]);
  });

  it('从宿主灌回的皮肤和字号会盖过缺省', () => {
    const skin = themePackFixture('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: {
        accent: '#E0B458',
        secondary: '#7A86D8',
        surface: '#171A2E',
        text: '#F0E6C8',
      },
    });
    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [skin],
      appearance: { scheme: 'dark', typeSize: 12, skinId: skin.id },
    });
    expect([next.skin.id, next.scheme, next.typeSize]).toEqual([skin.id, 'dark', 12]);
  });

  /**
   * **去重按 id，不按名字。**
   *
   * id 就是盘上的目录名，也是保存与删除唯一认得的那把键——两张卡片共用一个 id
   * 时，任何写操作都分不清点的是哪一张，留着两张就是在骗人。名字恰恰相反：
   * 从图片建的主题一律叫「我的主题」，按名字折叠会把几张互不相干的壁纸吞掉。
   */
  it('灌回的清单里同一个 id 出现两次时只留一条，且留先来的那条', () => {
    const first = themePackFixture('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
    });
    const second = { ...first, name: '后来的' };

    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [first, second],
    });

    expect(next.skins.map((entry) => entry.id)).toEqual([first.id]);
    expect(next.skins.map((entry) => entry.name)).toEqual([first.name]);
  });

  it('同名不同 id 的两张都留着——名字不是身份', () => {
    const one = themePackFixture('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
    });
    const other = themePackFixture('data:image/png;base64,bb', {
      appearance: 'dark',
      colors: { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
    });

    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [one, other],
    });

    expect(next.skins.map((entry) => entry.id).sort()).toEqual([one.id, other.id].sort());
  });

  it('正在用的那张已经在清单里时不再补一条', () => {
    const skin = themePackFixture('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
    });
    const selected = reduceApp(initialState(), { type: 'skin', skin });

    const next = reduceApp(selected, {
      type: 'hydrate-appearance',
      skins: [{ ...skin, name: '盘上那份' }],
    });

    expect(next.skins.map((entry) => entry.id)).toEqual([skin.id]);
  });

  it('宿主灌回原生风格 id 时能还原那一套', () => {
    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [],
      appearance: { skinId: 'native-paper' },
    });
    expect(next.skin.id).toBe('native-paper');
    expect(next.skin.origin).toBe('native');
  });
});

describe('发送快捷键状态', () => {
  it('切换发送方式只更新快捷键设置', () => {
    const current = { ...initialState(), route: 'files-page' as const };
    const next = reduceApp(current, {
      type: 'composer-send-shortcut',
      shortcut: 'enter',
    });

    expect(next).toEqual({
      ...current,
      composerSendShortcut: 'enter',
      composerSendShortcutRevision: 1,
    });
  });

  it('用户已经切换后，晚到的启动配置不再覆盖当前选择', () => {
    const startup = reduceApp(
      reduceApp(initialState(), {
        type: 'begin-composer-send-shortcut-hydration',
        requestId: 1,
      }),
      {
        type: 'hydrate-composer-send-shortcut',
        requestId: 1,
        shortcut: 'enter',
      },
    );
    expect(startup.composerSendShortcut).toBe('enter');

    const started = reduceApp(initialState(), {
      type: 'begin-composer-send-shortcut-hydration',
      requestId: 1,
    });
    const selected = reduceApp(started, {
      type: 'composer-send-shortcut',
      shortcut: 'enter',
    });
    const ignored = reduceApp(selected, {
      type: 'hydrate-composer-send-shortcut',
      requestId: 1,
      shortcut: 'modifier-enter',
    });
    expect(ignored.composerSendShortcut).toBe('enter');

    const refreshed = reduceApp(
      reduceApp(ignored, {
        type: 'begin-composer-send-shortcut-hydration',
        requestId: 2,
      }),
      {
        type: 'hydrate-composer-send-shortcut',
        requestId: 2,
        shortcut: 'modifier-enter',
      },
    );

    expect(refreshed.composerSendShortcut).toBe('modifier-enter');
  });

  it('较早请求的结果不能覆盖更新一轮读取的结果', () => {
    const first = reduceApp(initialState(), {
      type: 'begin-composer-send-shortcut-hydration',
      requestId: 1,
    });
    const second = reduceApp(first, {
      type: 'begin-composer-send-shortcut-hydration',
      requestId: 2,
    });
    const stale = reduceApp(second, {
      type: 'hydrate-composer-send-shortcut',
      requestId: 1,
      shortcut: 'modifier-enter',
    });
    const current = reduceApp(stale, {
      type: 'hydrate-composer-send-shortcut',
      requestId: 2,
      shortcut: 'modifier-enter',
    });

    expect(stale.composerSendShortcut).toBe('enter');
    expect(current.composerSendShortcut).toBe('modifier-enter');
  });
});

describe('应答出队', () => {
  it('按 requestId 从当前会话出队，不碰另一会话', () => {
    const pendingA = { id: 'pa', request: { type: 'input' as const, prompt: '?' } };
    const pendingB = { id: 'pb', request: { type: 'input' as const, prompt: '?' } };
    const next = reduceApp(
      {
        ...initialState(),
        currentSessionId: 'a',
        sessions: [
          { sessionId: 'a', workspaceId: 'w', phase: 'needs-input', pendingRequests: [pendingA] },
          { sessionId: 'b', workspaceId: 'w', phase: 'needs-input', pendingRequests: [pendingB] },
        ],
      },
      { type: 'answer', requestId: 'pa' },
    );
    expect(next.sessions.map((item) => item.pendingRequests.length)).toEqual([0, 1]);
  });
});

/**
 * **召唤带进来的那句开场白。**
 *
 * 两条各守一个不报错的坏形态：填了话却把用户留在没有输入框的那一屏（他看不见自己
 * 刚点的那句话去哪了），以及消费掉时顺手把他从别处拽走。
 */
describe('开场白落进输入框', () => {
  it('填一句话就把用户带到有输入框的那一屏，而不是留在插件页', () => {
    const next = reduceApp(
      { ...initialState(), route: 'plugins' },
      { type: 'compose-prompt', text: '帮我画一个登录页' },
    );

    expect(next.pendingPrompt).toBe('帮我画一个登录页');
    expect(next.route).toBe('launchpad');
  });

  /**
   * 空串是输入框自己发回来的「消费掉了」。**那一刻一个字都不许动路由**——用户此刻
   * 可能已经点进了别处，把他拽回起始页等于替他做了一次他没要的导航。
   */
  it('回报空串时只清那一格，不碰用户此刻在看的那一屏', () => {
    const next = reduceApp(
      { ...initialState(), route: 'files-page', pendingPrompt: '帮我画一个登录页' },
      { type: 'compose-prompt', text: '' },
    );

    expect(next.pendingPrompt).toBe('');
    expect(next.route).toBe('files-page');
  });
});

describe('浮层这一格', () => {
  it('设置正开着时，关面板那一下不许把设置也一起关掉', () => {
    // 面板里执行「打开设置」是两条 dispatch 同批：先开设置，再关面板。
    const withSettings = reduceApp(initialState(), { type: 'open-settings' });
    expect(reduceApp(withSettings, { type: 'close-palette' }).overlay).toBe('settings');
  });

  it('面板自己那一层照常关得掉', () => {
    const open = reduceApp(initialState(), { type: 'open-palette' });
    expect(open.overlay).toBe('palette');
    expect(reduceApp(open, { type: 'close-palette' }).overlay).toBe('none');
  });
});

describe('插件配置二级页状态', () => {
  const opened = () =>
    reduceApp(initialState(), { type: 'open-plugin-config', pluginId: 'fixture.plugin' });

  it('打开：route 落在插件页，pluginConfig 记下插件', () => {
    expect(opened()).toMatchObject({
      route: 'plugins',
      pluginConfig: { pluginId: 'fixture.plugin' },
    });
  });

  it('从别的页面直达也落到插件页', () => {
    const away = reduceApp(initialState(), { type: 'route', route: 'launchpad' });
    expect(
      reduceApp(away, { type: 'open-plugin-config', pluginId: 'fixture.plugin' }),
    ).toMatchObject({ route: 'plugins', pluginConfig: { pluginId: 'fixture.plugin' } });
  });

  it('关闭：清空 pluginConfig，route 仍是插件页', () => {
    const closed = reduceApp(opened(), { type: 'close-plugin-config' });
    expect(closed.route).toBe('plugins');
    expect(closed.pluginConfig).toBeUndefined();
  });

  it('侧栏再点「插件」（route 动作）回到列表', () => {
    const back = reduceApp(opened(), { type: 'route', route: 'plugins' });
    expect(back.route).toBe('plugins');
    expect(back.pluginConfig).toBeUndefined();
  });

  it('切到其他页面再回来，看到的是列表而非上一次的二级页（场景 3.5）', () => {
    const away = reduceApp(opened(), { type: 'route', route: 'launchpad' });
    expect(away.pluginConfig).toBeUndefined();
    expect(reduceApp(away, { type: 'route', route: 'plugins' }).pluginConfig).toBeUndefined();
  });

  it('选中会话、新建任务等改 route 的路径也不留下二级页', () => {
    const selected = reduceApp(opened(), { type: 'select-session', sessionId: 's1' });
    expect(selected.pluginConfig).toBeUndefined();
    const begun = reduceApp(opened(), { type: 'begin', sessionId: 's2', workspaceId: 'w' });
    expect(begun.pluginConfig).toBeUndefined();
  });

  it('没打开时关闭是空操作', () => {
    const state = initialState();
    expect(reduceApp(state, { type: 'close-plugin-config' })).toBe(state);
  });
});

it('从设置直达同owner配置后返回原设置栏目', () => {
  const original = { ...initialState(), route: 'launchpad' as const, overlay: 'settings' as const };
  const source = { pane: 'plugin:fixture.owner:settings' as const, title: '夹具设置' };
  const opened = reduceApp(original, {
    type: 'open-plugin-config',
    pluginId: 'fixture.owner',
    returnSettings: source,
  });
  expect(opened.overlay).toBe('none');
  expect(opened.pluginConfig?.returnSettings).toEqual(source);
  const returned = reduceApp(opened, { type: 'close-plugin-config' });
  expect(returned.overlay).toBe('settings');
  expect(returned.settingsPane).toBe(source.pane);
  expect(returned.pluginConfig).toBeUndefined();
});
