import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import {
  ModelRuntimeProvider,
  TaskModelScope,
  useTaskModelChoice,
} from '@/features/models/application/task-model-choice.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function modelOf(id: string, name: string): ListedModel {
  return {
    id,
    channelId: 'c',
    channelDisplayName: '来源甲',
    displayName: name,
    remoteModelId: id,
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    available: true,
    references: [],
  };
}
const MODELS = [modelOf('a', '模型甲'), modelOf('b', '模型乙'), modelOf('c', '模型丙')];

function hostWith(favorites: string[]) {
  let doc: {
    revision: number;
    items: { profileId: string; parameters: Record<string, number> }[];
  } = {
    revision: 1,
    items: favorites.map((profileId) => ({ profileId, parameters: { temperature: 1 } })),
  };
  const call = vi.fn<HostBridge['call']>(async (method, params) => {
    if (method === 'model.presentation.get') {
      return {
        revision: 1,
        grouping: 'provider',
        sourceOrder: [],
        hiddenProfileIds: [],
        groups: [],
      };
    }
    if (method === 'model.favorites.list') {
      return doc;
    }
    if (method === 'model.favorites.save') {
      const { profileId, remove, parameters } = params as {
        profileId: string;
        remove: boolean;
        parameters: Record<string, number>;
      };
      const rest = doc.items.filter((item) => item.profileId !== profileId);
      doc = {
        revision: doc.revision + 1,
        items: remove ? rest : [...rest, { profileId, parameters }],
      };
      return doc;
    }
    return {};
  });
  return { call, bridge: { call } as unknown as HostBridge };
}

function Picker() {
  const scope = useTaskModelChoice('w', 's');
  return (
    <TaskModelScope value={scope}>
      <ComposerModel
        models={MODELS}
        currentModelId="a"
        onSelect={() => undefined}
        onConfigure={() => undefined}
      />
    </TaskModelScope>
  );
}

function mount(bridge: HostBridge) {
  return render(
    <ModelRuntimeProvider bridge={bridge}>
      <Picker />
    </ModelRuntimeProvider>,
  );
}

async function openMenu() {
  await userEvent.setup().click(document.querySelector('[data-composer-model]')!);
  return waitFor(() => {
    const menu = document.querySelector<HTMLElement>('[data-model-menu]');
    expect(menu).not.toBeNull();
    return menu!;
  });
}

function pinned(menu: HTMLElement, kind: 'favorites' | 'recents'): string[] {
  return Array.from(
    menu.querySelectorAll<HTMLElement>(`[data-model-pinned="${kind}"] [data-model-option]`),
  ).map((row) => row.dataset.modelOption!);
}

it('首次使用两组都为空时不出组头；收藏来自宿主那份收藏文档', async () => {
  const empty = hostWith([]);
  mount(empty.bridge);
  let menu = await openMenu();
  await waitFor(() => expect(empty.call).toHaveBeenCalledWith('model.favorites.list', {}));
  expect(menu.querySelector('[data-model-pinned]')).toBeNull();
  cleanup();

  const host = hostWith(['b']);
  mount(host.bridge);
  menu = await openMenu();
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['b']));
  expect(menu.querySelector('[data-model-pinned="recents"]')).toBeNull();
});

it('选过的模型进入「最近使用」，跨重新挂载保留，且不与收藏重复', async () => {
  const host = hostWith(['b']);
  mount(host.bridge);
  const user = userEvent.setup();
  for (const id of ['c', 'b', 'a']) {
    const menu = await openMenu();
    await user.click(
      await waitFor(() => {
        const row = menu.querySelector<HTMLElement>(
          `[data-model-channel-group] [data-model-option="${id}"]`,
        );
        expect(row).not.toBeNull();
        return row!;
      }),
    );
  }
  cleanup();
  mount(host.bridge);
  const menu = await openMenu();
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['b']));
  // 最近用的在前；已收藏的乙不重复出现。
  expect(pinned(menu, 'recents')).toEqual(['a', 'c']);
});

it('点星标收藏 / 取消收藏写回宿主，保留已收藏项的参数', async () => {
  const host = hostWith(['b']);
  mount(host.bridge);
  const menu = await openMenu();
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['b']));
  fireEvent.click(menu.querySelector('[data-model-channel-group] [data-model-favorite="c"]')!);
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['b', 'c']));
  fireEvent.click(menu.querySelector('[data-model-pinned="favorites"] [data-model-favorite="b"]')!);
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['c']));
  const saves = host.call.mock.calls.filter(([method]) => method === 'model.favorites.save');
  expect(saves.map(([, params]) => params)).toEqual([
    expect.objectContaining({ profileId: 'c', remove: false, revision: 1 }),
    expect.objectContaining({ profileId: 'b', remove: true, parameters: { temperature: 1 } }),
  ]);
});

it('⌘D 收藏当前聚焦的那一行', async () => {
  const host = hostWith([]);
  mount(host.bridge);
  const menu = await openMenu();
  await waitFor(() => expect(host.call).toHaveBeenCalledWith('model.favorites.list', {}));
  const row = menu.querySelector<HTMLElement>(
    '[data-model-channel-group] [data-model-option="c"]',
  )!;
  row.focus();
  fireEvent.keyDown(row, { key: 'd', metaKey: true });
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['c']));
});

it('搜索时只列匹配结果，不分这两组', async () => {
  const host = hostWith(['b']);
  mount(host.bridge);
  const menu = await openMenu();
  await waitFor(() => expect(pinned(menu, 'favorites')).toEqual(['b']));
  fireEvent.change(menu.querySelector('input')!, { target: { value: '模型' } });
  await waitFor(() => expect(menu.querySelector('[data-model-pinned]')).toBeNull());
  expect(menu.querySelectorAll('[data-model-option]').length).toBe(3);
});
