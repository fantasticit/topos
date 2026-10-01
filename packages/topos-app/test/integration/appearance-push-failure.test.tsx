import { createPreferenceService } from '@/features/preferences/data/preferences-service.js';
import { useMemo } from 'react';
/**
 * 存主题失败**必须有人知道**，且重连之后要自己补上。
 *
 * 事故原形：sidecar 崩了，`desktop.skin.save` 的帧进了黑洞，而钩子里那句
 * `.catch(() => undefined)` 把一切吞掉。用户看到的是"传完图立刻生效、刷新就没了"，
 * 界面、控制台、日志三处同时无声。
 *
 * 这里**不测提示文案**（那是表现层），测的是两件行为：失败被交给了上层；
 * 换一条新通道之后皮肤会被重新写下去。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useReducer, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { appearanceSnapshotOf } from '@/app/composition/use-workspace-appearance.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { useAppearanceSync } from '@/features/preferences/application/use-appearance-sync.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { userSkinOf } from '@/shared/theme/skin.js';
import { createAppearanceFakeHost } from '../fake-host.js';

const pictured = userSkinOf('data:image/png;base64,aa', {
  appearance: 'dark',
  colors: {
    accent: '#E0B458',
    secondary: '#7A86D8',
    surface: '#171A2E',
    text: '#F0E6C8',
  },
});

function hostThatRefusesSave(): ReturnType<typeof createAppearanceFakeHost> {
  const host = createAppearanceFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'desktop.skin.save') {
      host.calls.push({ method, ...(params === undefined ? {} : { params }) });
      throw new Error('宿主通道已断开。');
    }
    return original(method, params);
  };
  return host;
}

afterEach(() => {
  cleanup();
});

/*
 * 外观快照走 `appearanceSnapshotOf`，**不在用例里手抄一份字段清单**：手抄的那一份
 * 每加一格外观就要跟着改一次，而漏改不会红在"少记了一格"上，只会红在类型上——
 * 换句话说它守不住自己想守的东西。用与生产同一个函数，用例才真的在问"推上去的是
 * 界面此刻的外观"。
 */
describe('存主题失败不许无声', () => {
  it('保存被拒时把失败交给上层', async () => {
    const host = hostThatRefusesSave();
    const seen: unknown[] = [];
    let apply!: () => void;

    function Harness() {
      const [bridge, setBridge] = useState<HostBridge | undefined>();
      const [state, dispatch] = useReducer(reduceApp, initialState());
      apply = () => {
        dispatch({ type: 'skin', skin: pictured });
      };
      useAppearanceSync(
        useMemo(() => createPreferenceService(bridge), [bridge]),
        appearanceSnapshotOf(state),
        dispatch,
        (error) => {
          seen.push(error);
        },
      );
      useEffect(() => {
        setBridge(host);
      }, []);
      return <span data-skin={state.skin.id} />;
    }

    render(<Harness />);
    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'desktop.settings')).toBe(true);
    });
    apply();
    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]).toBeInstanceOf(Error);
  });

  it('换一条通道之后把没存上的皮肤补写下去', async () => {
    const first = hostThatRefusesSave();
    const second = createAppearanceFakeHost();
    let apply!: () => void;
    let reconnect!: () => void;

    function Harness() {
      const [bridge, setBridge] = useState<HostBridge | undefined>();
      const [state, dispatch] = useReducer(reduceApp, initialState());
      apply = () => {
        dispatch({ type: 'skin', skin: pictured });
      };
      reconnect = () => {
        setBridge(second);
      };
      useAppearanceSync(
        useMemo(() => createPreferenceService(bridge), [bridge]),
        appearanceSnapshotOf(state),
        dispatch,
      );
      useEffect(() => {
        setBridge(first);
      }, []);
      return <span data-skin={state.skin.id} />;
    }

    render(<Harness />);
    await waitFor(() => {
      expect(first.calls.some((entry) => entry.method === 'desktop.settings')).toBe(true);
    });
    apply();
    await waitFor(() => {
      expect(first.calls.some((entry) => entry.method === 'desktop.skin.save')).toBe(true);
    });
    reconnect();
    await waitFor(() => {
      expect(second.calls.some((entry) => entry.method === 'desktop.skin.save')).toBe(true);
    });
    expect(second.calls.find((entry) => entry.method === 'desktop.skin.save')?.params?.id).toBe(
      pictured.id,
    );
  });
});
