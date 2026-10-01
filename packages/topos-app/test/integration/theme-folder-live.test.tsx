import { createPreferenceService } from '@/features/preferences/data/preferences-service.js';
import { useMemo } from 'react';
/**
 * **往主题目录里放一份新主题，选择器里当场多一张**——不许要求重启。
 *
 * 宿主那侧看着 `<home>/desktop/themes`，改动一到就播一条 `desktop` 信封
 * （`createSkinWatchPool` → `emitDesktop`）。这一份钉的是客户端收到之后**把清单
 * 重读了**，而不是只把"此刻选中的那张"重读一遍——用户手动放进来的主题恰恰不是
 * 选中的那张，只认 `skinId` 的话，信封收到了、盘上也有了，屏幕上还是没有它。
 *
 * 顺带钉住去重：宿主报回来的清单里若有重号，选择器不许摆出两张点不开的卡片。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useReducer, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { appearanceSnapshotOf } from '@/app/composition/use-workspace-appearance.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { useAppearanceSync } from '@/features/preferences/application/use-appearance-sync.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createAppearanceFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

const OCEAN = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

const DROPPED_IN = { ...OCEAN, id: 'hand-made', name: '手放进来的' };

/** 盘上的主题清单由 `shelf` 说了算，随时可以换一份——正是用户往目录里拷东西那一刻。 */
function shelvedHost(shelf: { skins: unknown[] }): ReturnType<typeof createAppearanceFakeHost> {
  const host = createAppearanceFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    host.calls.push(params === undefined ? { method } : { method, params });
    if (method === 'desktop.settings') {
      return { appearance: { skinId: OCEAN.id, scheme: 'dark' } };
    }
    if (method === 'desktop.skin.list') {
      return shelf.skins;
    }
    if (method === 'desktop.remember-appearance' || method === 'desktop.skin.save') {
      return {};
    }
    return original(method, params);
  };
  return host;
}

function Harness({ host }: { host: HostBridge }) {
  const [bridge, setBridge] = useState<HostBridge | undefined>();
  const [state, dispatch] = useReducer(reduceApp, initialState());
  useAppearanceSync(
    useMemo(() => createPreferenceService(bridge), [bridge]),
    appearanceSnapshotOf(state),
    dispatch,
  );
  useEffect(() => {
    setBridge(host);
  }, [host]);
  return <span data-listed={state.skins.map((skin) => skin.id).join(',')} />;
}

function listed(): string | null | undefined {
  return document.querySelector('[data-listed]')?.getAttribute('data-listed');
}

/*
 * 外观快照走 `appearanceSnapshotOf`，**不在用例里手抄一份字段清单**：手抄的那一份
 * 每加一格外观就要跟着改一次，而漏改不会红在"少记了一格"上，只会红在类型上——
 * 换句话说它守不住自己想守的东西。用与生产同一个函数，用例才真的在问"推上去的是
 * 界面此刻的外观"。
 */
describe('主题目录里多了一份', () => {
  it('宿主播一声之后，选择器里就有它了——不必重启', async () => {
    const shelf: { skins: unknown[] } = { skins: [OCEAN] };
    const host = shelvedHost(shelf);

    render(<Harness host={host} />);
    await waitFor(() => {
      expect(listed()).toBe(OCEAN.id);
    });

    // 用户在文件管理器里拷了一个主题目录进去，宿主看见了。
    shelf.skins = [OCEAN, DROPPED_IN];
    host.emit({ type: 'desktop', change: 'appearance' });

    await waitFor(() => {
      expect(listed()).toBe(`${OCEAN.id},${DROPPED_IN.id}`);
    });
  });

  it('宿主报回来的清单里有重号时，选择器只摆一张', async () => {
    const shelf: { skins: unknown[] } = { skins: [OCEAN] };
    const host = shelvedHost(shelf);

    render(<Harness host={host} />);
    await waitFor(() => {
      expect(listed()).toBe(OCEAN.id);
    });

    shelf.skins = [OCEAN, DROPPED_IN, { ...DROPPED_IN, name: '重号的那张' }];
    host.emit({ type: 'desktop', change: 'appearance' });

    await waitFor(() => {
      expect(listed()).toBe(`${OCEAN.id},${DROPPED_IN.id}`);
    });
  });
});
