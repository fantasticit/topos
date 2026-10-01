import { describe, expect, it } from 'vitest';

import { desktopPetPropsOf, initialState, reduceApp } from '@/app/composition/app-state.js';
import {
  listedExperts,
  listedSkills,
  matchingSkills,
  type LaunchpadAsset,
} from '@/features/skill-catalog/model/launchpad-asset.js';
import { themePackFixture } from '../fixtures/theme-pack.js';

const assets: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'alpha', workspaceId: 'w1', summary: 'slides' },
  { kind: 'skill', id: 'beta', workspaceId: 'w2' },
  { kind: 'expert', id: 'gamma', workspaceId: 'w1' },
];

describe('外观状态', () => {
  it('内置动画宠物选中后进入主界面桌宠属性', () => {
    const props = desktopPetPropsOf({ ...initialState(), selectedPetId: 'mai-senpai' });

    expect(props.pet?.id).toBe('mai-senpai');
    expect(props.pet).toHaveProperty('spritesheet');
  });

  it('桌宠默认显示，可以关闭，并从宿主配置恢复', () => {
    expect(initialState().petVisible).toBe(true);
    expect(initialState().petScale).toBe(1);

    const hidden = reduceApp(initialState(), { type: 'pet-visibility', visible: false });
    expect(hidden.petVisible).toBe(false);

    const restored = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [],
      appearance: { petVisible: false },
    });
    expect(restored.petVisible).toBe(false);

    const resized = reduceApp(initialState(), { type: 'pet-scale', scale: 0.8 });
    expect(resized.petScale).toBe(0.8);

    const enlarged = reduceApp(initialState(), { type: 'pet-scale', scale: 4 });
    expect(enlarged.petScale).toBe(4);
    expect(reduceApp(initialState(), { type: 'pet-scale', scale: 4.1 }).petScale).toBe(4);
  });

  it('独立桌宠窗口存在时不再向输入框里塞第二只', () => {
    expect(desktopPetPropsOf(initialState(), false).petVisible).toBe(false);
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
    const current = { ...initialState(), route: 'library' as const };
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
      shortcut: 'enter',
    });
    const current = reduceApp(stale, {
      type: 'hydrate-composer-send-shortcut',
      requestId: 2,
      shortcut: 'enter',
    });

    expect(stale.composerSendShortcut).toBe('modifier-enter');
    expect(current.composerSendShortcut).toBe('enter');
  });
});

describe('技能清单', () => {
  it('列出全部技能，不按工作区裁，也不含专家', () => {
    expect(listedSkills(assets).map((item) => item.id)).toEqual(['alpha', 'beta']);
  });

  it('列出全部专家，不含技能', () => {
    expect(listedExperts(assets).map((item) => item.id)).toEqual(['gamma']);
  });

  it('按标识或摘要过滤', () => {
    const skills = listedSkills(assets);
    expect(matchingSkills(skills, 'BET').map((item) => item.id)).toEqual(['beta']);
    expect(matchingSkills(skills, 'sli').map((item) => item.id)).toEqual(['alpha']);
    expect(matchingSkills(skills, '').map((item) => item.id)).toEqual(['alpha', 'beta']);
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
      { ...initialState(), route: 'connectors' },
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
      { ...initialState(), route: 'library', pendingPrompt: '帮我画一个登录页' },
      { type: 'compose-prompt', text: '' },
    );

    expect(next.pendingPrompt).toBe('');
    expect(next.route).toBe('library');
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
