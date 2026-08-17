import { describe, expect, it } from 'vitest';

import { pullAppearance } from '@/appearance-sync.js';
import { initialState, reduceApp } from '@/app-state.js';
import { createFakeHost } from './fake-host.js';

describe('从宿主灌回外观', () => {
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
