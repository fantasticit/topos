/**
 * **主题清单读失败，不许把清单清空，也不许一个字都不说。**
 *
 * 症状很具体：`desktop.skin.list` 那一次 RPC 瞬时失败（宿主正在重启、管道刚断），
 * 而调用处把它 `.catch(() => [])` 掉了——空数组一路走到 `dispatch({type:'skins'})`，
 * 选择器里所有用户主题当场消失，只剩正用着的那一张（`mergeSkins` 保住的）。
 * 界面上没有任何提示，也没有第二次机会：`adoptAppearance` 是**推送**触发的，
 * 这一条信封过去了就没有下一条，不像 `pullAppearance` 还能靠重连再灌一遍。
 *
 * 裁决是**让它抛**：同一个函数里 `desktop.settings` 本来就是抛的，两条 RPC 同等
 * 对待；抛出去之后清单一个字节都没动（`skins` 动作根本没发），失败则从既有的
 * `onError` 出口露头。判据是结构标志（还剩几个 `[data-skin-option]`、有没有
 * `[data-host-error]`），不断言文案。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { adoptAppearance } from '@/features/preferences/data/appearance-sync.js';

import { createAppearanceFakeHost } from '../fake-host.js';

const OCEAN = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

const SAND = {
  ...OCEAN,
  id: 'sand-day',
  name: '沙丘',
  appearance: 'light',
  colors: { accent: '#B4622A', secondary: '#8A7B62', surface: '#FAF4E8', text: '#2C2418' },
};

/** 一台盘上有两套主题的机器；`listBroken` 一翻，`skin.list` 就开始失败。 */
function listableHost(flags: { listBroken: boolean }): ReturnType<typeof createAppearanceFakeHost> {
  const host = createAppearanceFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'desktop.settings') {
      return { nameSkipped: true, appearance: { skinId: OCEAN.id, scheme: 'dark' } };
    }
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return {
        currentId: 'model',
        profiles: [
          { id: 'model', channelId: 'channel', remoteModelId: 'model', displayName: '模型' },
        ],
      };
    }
    if (method === 'desktop.skin.list') {
      if (flags.listBroken) {
        throw new Error('宿主通道已断开。');
      }
      return [OCEAN, SAND];
    }
    if (method === 'desktop.remember-appearance' || method === 'desktop.skin.save') {
      return {};
    }
    return original(method, params);
  };
  return host;
}

afterEach(() => {
  cleanup();
  const root = document.documentElement;
  for (const name of ['data-bg-image', 'data-bg-mask', 'data-scheme', 'data-skin']) {
    root.removeAttribute(name);
  }
  root.style.removeProperty('background-image');
});

describe('主题清单读不出来', () => {
  it('adoptAppearance 把失败抛出去，而不是拿一张空清单去覆盖', async () => {
    const host = listableHost({ listBroken: true });
    const seen: string[] = [];

    await expect(
      adoptAppearance(host, (action) => {
        seen.push(action.type);
      }),
    ).rejects.toThrow('宿主通道已断开。');
    expect(seen).toEqual([]);
  });

  /*
   * 灌回那条路也得有出口。它此前是 `pullAppearance(...).then().finally()`——**一条
   * `catch` 都没有**，于是 `desktop.settings` 抛出去时那次拒绝无人接手（Node 22 对
   * 未处理拒绝的默认反应是把进程带走），而界面上照样一个字都没有。清单这条 RPC
   * 现在也会抛，这个口子就从"理论上"变成了每次宿主重启都可能撞上。
   */
  it('开局灌回时清单读失败：界面上出现错误出口，而不是一次无人接手的拒绝', async () => {
    const host = listableHost({ listBroken: true });

    render(
      <App
        bridge={host}
        initial={{ ...initialState(), overlay: 'settings', settingsPane: 'appearance' }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-host-error]')).not.toBeNull();
    });
  });

  it('推送时清单读失败：选择器里的主题一个没少，界面上出现错误出口', async () => {
    const flags = { listBroken: false };
    const host = listableHost(flags);

    render(
      <App
        bridge={host}
        initial={{ ...initialState(), overlay: 'settings', settingsPane: 'appearance' }}
      />,
    );
    await waitFor(() => {
      expect(document.querySelectorAll('[data-skin-option]').length).toBeGreaterThanOrEqual(2);
    });
    const before = document.querySelectorAll('[data-skin-option]').length;

    flags.listBroken = true;
    host.emit({ type: 'desktop', change: 'appearance' });

    await waitFor(() => {
      expect(document.querySelector('[data-host-error]')).not.toBeNull();
    });
    expect(document.querySelectorAll('[data-skin-option]').length).toBe(before);
  });
});
