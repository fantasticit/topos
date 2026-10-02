/**
 * **首帧要画成上一次那个样子，而不是出厂缺省。**
 *
 * 用户报的是「先白后黑」。真相比"颜色晚到"宽：整副外壳——配色、侧栏有哪些入口——
 * 都先按出厂缺省画一遍，等宿主首轮拉取回话之后再换掉。这一份用例钉的就是那两格
 * 在**第一次渲染**上的取值，以及"缓存不是第二个真相来源"这条：
 *
 *  - 没缓存 / 缓存坏了 → 逐字退回今天的行为；
 *  - 有缓存 → 首帧即按它画；
 *  - 宿主回话 → 无条件盖掉缓存说的那一份。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { FIRST_PAINT_KEY } from '@/app/bootstrap/first-paint.js';
import { desktopPetPropsOf, initialState } from '@/app/composition/app-state.js';
import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { STANDALONE_PET_STORAGE_KEY } from '@/platform/desktop/standalone-pet-window.js';
import { createFakeHost } from '../../fake-host.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.scheme;
});

beforeEach(() => {
  localStorage.clear();
});

function remember(
  scheme: string,
  surfaces: readonly { readonly id: string; readonly title: string; readonly icon: string }[],
  pet?: { readonly visible: boolean; readonly id: string; readonly scale: number },
): void {
  localStorage.setItem(
    FIRST_PAINT_KEY,
    JSON.stringify({
      scheme,
      surfaces,
      ...(pet === undefined
        ? {}
        : { petVisible: pet.visible, selectedPetId: pet.id, petScale: pet.scale }),
    }),
  );
}

/** 侧栏上那几个插件入口，按出现顺序。 */
function pluginEntries(): string[] {
  return [...document.querySelectorAll('[data-nav-route]')].map(
    (node) => node.getAttribute('data-nav-route') ?? '',
  );
}

it('没有缓存时初始配色仍是今天那一档', () => {
  expect(initialState().scheme).toBe('light');
});

it('上一次是暗色，初始配色就是暗色', () => {
  remember('dark', []);
  expect(initialState().scheme).toBe('dark');
});

it('上一次选择的桌宠直接进入初始状态，不先画默认宠物', () => {
  remember('dark', [], { visible: true, id: 'mai-senpai', scale: 2 });
  expect(initialState()).toMatchObject({
    petVisible: true,
    selectedPetId: 'mai-senpai',
    petScale: 2,
  });
});

it('旧版首帧缓存没有宠物字段时，从现有独立桌宠快照迁移', () => {
  remember('dark', []);
  localStorage.setItem(
    STANDALONE_PET_STORAGE_KEY,
    JSON.stringify({
      visible: false,
      selectedPetId: 'mai-senpai',
      petScale: 2,
      phase: 'idle',
    }),
  );
  expect(initialState()).toMatchObject({
    petVisible: false,
    selectedPetId: 'mai-senpai',
    petScale: 2,
  });
});

it('缺少动作资料的宠物快照不会绕过结构校验进入首帧', () => {
  localStorage.setItem(
    STANDALONE_PET_STORAGE_KEY,
    JSON.stringify({
      visible: true,
      selectedPetId: 'custom-pet',
      petScale: 2,
      phase: 'idle',
      pet: {
        id: 'custom-pet',
        name: '自定义宠物',
        description: '用户安装的测试宠物',
        origin: 'user',
        spritesheet: 'data:image/webp;base64,UklGRg==',
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
      },
    }),
  );
  const props = desktopPetPropsOf(initialState());
  render(<DesktopPet phase={undefined} pet={props.pet} scale={props.petScale} />);
  expect(document.querySelector('[data-desktop-pet]')?.getAttribute('data-pet-id')).toBe(
    'mai-senpai',
  );
});

it('缓存坏了退回今天那一档，不抛', () => {
  localStorage.setItem(FIRST_PAINT_KEY, '{这不是 JSON');
  expect(initialState().scheme).toBe('light');
});

it('上一次亮着的插件入口，首轮拉取回话之前就在侧栏上', () => {
  remember('dark', [
    { id: 'reader', title: '资料阅读', icon: 'book-open' },
    { id: 'fixture-planner', title: '计划管理', icon: 'clipboard-text' },
  ]);
  const host = createFakeHost();
  host.call = () => new Promise(() => undefined); // 永远不回话：这就是"灌回之前"
  render(<App bridge={host} />);
  expect(pluginEntries()).toEqual(['reader', 'fixture-planner']);
});

it('没有缓存时首轮拉取之前一个插件入口都不画——不凭空造一个', () => {
  const host = createFakeHost();
  host.call = () => new Promise(() => undefined);
  render(<App bridge={host} />);
  expect(pluginEntries()).toEqual([]);
});

it('宿主说这几块关着，缓存里那几个入口当场消失', async () => {
  remember('dark', [
    { id: 'reader', title: '资料阅读', icon: 'book-open' },
    { id: 'fixture-planner', title: '计划管理', icon: 'clipboard-text' },
  ]);
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'capability.list') {
      return [
        { id: 'reader', packageName: '@fixture/reader', enabled: false, selfEnabled: false },
        {
          id: 'fixture-planner',
          packageName: '@fixture/scheduler',
          enabled: false,
          selfEnabled: false,
        },
      ];
    }
    if (method === 'plugin.list') {
      return [];
    }
    return original(method, params);
  };
  render(<App bridge={host} />);
  await waitFor(() => {
    expect(pluginEntries()).toEqual([]);
  });
});

it('首轮拉取回话之前，一个字都不往缓存里写', () => {
  const host = createFakeHost();
  host.call = () => new Promise(() => undefined);
  render(<App bridge={host} />);
  /*
   * **写的时机是这条不变式里有区分力的那一半。**
   *
   * 值那一半区分不出来：首轮拉取之前屏幕上画的本来就是缓存说的那一份，写回去与不写
   * 内容相同。真正会坏的是**时机**——一台还没问过宿主的机器把"当前屏幕"当成结论记
   * 下来，而当前屏幕此刻只是出厂缺省。这一条就盯着它：没有缓存 + 宿主永不回话，
   * 盘上必须仍然是空的。
   *
   * `render` 走 `act`，挂载那一轮的 effect 已经跑完了，所以这里不需要任何等待。
   */
  expect(localStorage.getItem(FIRST_PAINT_KEY)).toBeNull();
});

it('能力清单先到、外观仍在读取时，不把默认宠物写进缓存', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  let capabilitiesLoaded = false;
  host.call = async (method, params) => {
    if (method === 'capability.list') {
      capabilitiesLoaded = true;
      return [];
    }
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/reader',
          version: '0.0.1',
          digest: 'sha256:reader',
          source: 'bundled',
          state: 'active',
          capability: { title: '资料阅读', description: '阅读资料', icon: null },
          surfaces: [
            {
              id: 'reader',
              title: '资料阅读',
              icon: 'book-open',
              slot: 'route',
              layout: 'page',
              lifecycle: 'runtime',
            },
          ],
        },
      ];
    }
    if (method === 'desktop.settings') {
      return new Promise(() => undefined);
    }
    return original(method, params);
  };

  render(<App bridge={host} />);
  await waitFor(() => expect(capabilitiesLoaded).toBe(true));
  expect(localStorage.getItem(FIRST_PAINT_KEY)).toBeNull();
});

it('能力清单已到但权威外观读取失败时，不把当前画面写进缓存', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  let petListingFailed = false;
  host.call = async (method, params) => {
    if (method === 'capability.list') {
      return [];
    }
    if (method === 'desktop.pet.list') {
      petListingFailed = true;
      throw new Error('宠物清单读取失败');
    }
    return original(method, params);
  };

  render(<App bridge={host} />);
  await waitFor(() => expect(petListingFailed).toBe(true));
  expect(localStorage.getItem(FIRST_PAINT_KEY)).toBeNull();
});

it('首轮拉取走完之后，屏幕上这一份被记下来给下一次开机用', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'capability.list') {
      return [{ id: 'reader', packageName: '@fixture/reader', enabled: true, selfEnabled: true }];
    }
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/reader',
          version: '0.0.1',
          digest: 'sha256:reader',
          source: 'bundled',
          state: 'active',
          capability: { title: '资料阅读', description: '阅读资料', icon: null },
          surfaces: [
            {
              id: 'reader',
              title: '资料阅读',
              icon: 'book-open',
              slot: 'route',
              layout: 'page',
              lifecycle: 'runtime',
            },
          ],
        },
      ];
    }
    if (method === 'desktop.settings') {
      return { appearance: { scheme: 'dark' } };
    }
    return original(method, params);
  };
  render(<App bridge={host} />);
  await waitFor(() => {
    expect(JSON.parse(localStorage.getItem(FIRST_PAINT_KEY) ?? 'null')).toEqual({
      scheme: 'dark',
      surfaces: [{ id: 'reader', title: '资料阅读', icon: 'book-open' }],
      petVisible: true,
      selectedPetId: 'mai-senpai',
      petScale: 1,
    });
  });
});
