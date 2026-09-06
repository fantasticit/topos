import { describe, expect, it } from 'vitest';

import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { pullAppearance, pushAppearance } from '@/features/preferences/data/appearance-sync.js';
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
