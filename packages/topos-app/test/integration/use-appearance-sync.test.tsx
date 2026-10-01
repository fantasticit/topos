import { createPreferenceService } from '@/features/preferences/data/preferences-service.js';
import { useMemo } from 'react';
/**
 * 桌面宿主是后连上的。灌回完成前进去 `remember-appearance`，会把缺省「原生」
 * 写回盘上——刷新之后壁纸就像没存过。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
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

afterEach(() => {
  cleanup();
});

/*
 * 外观快照走 `appearanceSnapshotOf`，**不在用例里手抄一份字段清单**：手抄的那一份
 * 每加一格外观就要跟着改一次，而漏改不会红在"少记了一格"上，只会红在类型上——
 * 换句话说它守不住自己想守的东西。用与生产同一个函数，用例才真的在问"推上去的是
 * 界面此刻的外观"。
 */
describe('外观同步不得用缺省盖掉已存皮肤', () => {
  it('宿主刚连上、灌回还没回来时，不准把原生写回去', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        await gate;
        return { appearance: { scheme: pictured.appearance, skinId: pictured.id } };
      }
      if (method === 'desktop.skin.list') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return [pictured];
      }
      return original(method, params);
    };

    function Harness() {
      const [bridge, setBridge] = useState<HostBridge | undefined>();
      const [state, dispatch] = useReducer(reduceApp, initialState());
      useAppearanceSync(
        useMemo(() => createPreferenceService(bridge), [bridge]),
        appearanceSnapshotOf(state),
        dispatch,
      );
      useEffect(() => {
        setBridge(host);
      }, []);
      return <span data-restored-skin={state.skin.id} />;
    }

    render(<Harness />);
    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'desktop.settings')).toBe(true);
    });
    expect(host.calls.filter((entry) => entry.method === 'desktop.remember-appearance')).toEqual(
      [],
    );
    release();
    await waitFor(() => {
      expect(
        document.querySelector('[data-restored-skin]')?.getAttribute('data-restored-skin'),
      ).toBe(pictured.id);
    });
  });

  it('清单是空的、只记得皮肤标识时，灌回失败也不准把原生写回去', async () => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return { appearance: { scheme: pictured.appearance, skinId: pictured.id } };
      }
      if (method === 'desktop.skin.list') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return [];
      }
      return original(method, params);
    };

    function Harness() {
      const [bridge, setBridge] = useState<HostBridge | undefined>();
      const [state, dispatch] = useReducer(reduceApp, initialState());
      useAppearanceSync(
        useMemo(() => createPreferenceService(bridge), [bridge]),
        appearanceSnapshotOf(state),
        dispatch,
      );
      useEffect(() => {
        setBridge(host);
      }, []);
      return <span data-scheme={state.scheme} />;
    }

    render(<Harness />);
    await waitFor(() => {
      expect(document.querySelector('[data-scheme]')?.getAttribute('data-scheme')).toBe(
        pictured.appearance,
      );
    });
    expect(
      host.calls
        .filter((entry) => entry.method === 'desktop.remember-appearance')
        .map((entry) => entry.params?.skinId),
    ).not.toContain('native');
  });

  it('灌回结束之后选中用户皮肤，会把清单写给宿主', async () => {
    const host = createAppearanceFakeHost();
    let apply!: (skin: typeof pictured) => void;

    function Harness() {
      const [bridge, setBridge] = useState<HostBridge | undefined>();
      const [state, dispatch] = useReducer(reduceApp, initialState());
      apply = (skin) => {
        dispatch({ type: 'skin', skin });
      };
      useAppearanceSync(
        useMemo(() => createPreferenceService(bridge), [bridge]),
        appearanceSnapshotOf(state),
        dispatch,
      );
      useEffect(() => {
        setBridge(host);
      }, []);
      return <span data-scheme={state.scheme} data-skin={state.skin.id} />;
    }

    render(<Harness />);
    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'desktop.settings')).toBe(true);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-scheme]')).not.toBeNull();
    });
    apply(pictured);
    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'desktop.skin.save')).toBe(true);
    });
    const saved = host.calls.find((entry) => entry.method === 'desktop.skin.save');
    expect(saved?.params?.id).toBe(pictured.id);
  });
});

/*
 * **外观的每一格改了都要记到盘上。** 推送前有一道「和上次推的一样就不推」的闸，从前那把
 * 键只拼了配色、字体、字号与皮肤：只改等宽字体、代码字号、动效或字体平滑时键不变，
 * 屏幕上立刻生效、盘上一个字都没记，重启就回去了——而没有任何一处报错。
 */
describe('只改一格也要记到盘上', () => {
  it('桌宠显示偏好', async () => {
    const host = createAppearanceFakeHost();
    let dispatchApp: (action: Parameters<typeof reduceApp>[1]) => void = () => undefined;
    function Harness() {
      const [state, dispatch] = useReducer(reduceApp, initialState());
      dispatchApp = dispatch;
      useAppearanceSync(
        useMemo(() => createPreferenceService(host), []),
        appearanceSnapshotOf(state),
        dispatch,
      );
      return null;
    }

    render(<Harness />);
    await waitFor(() =>
      expect(host.calls.some((call) => call.method === 'desktop.skin.list')).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    act(() => dispatchApp({ type: 'pet-visibility', visible: false }));
    await waitFor(() => {
      const remembered = host.calls.filter((call) => call.method === 'desktop.remember-appearance');
      expect(remembered.at(-1)?.params?.petVisible).toBe(false);
    });
  });

  it.each([
    ['monoFont', { monoFont: 'JetBrains Mono' }],
    ['codeSize', { codeSize: 15 }],
    ['motion', { motion: 'reduced' }],
    ['fontSmoothing', { fontSmoothing: false }],
  ] as const)('%s', async (field, patch) => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        host.calls.push({ method });
        return { appearance: {} };
      }
      if (method === 'desktop.skin.list') {
        host.calls.push({ method });
        return [];
      }
      return original(method, params);
    };
    let dispatchApp: (action: Parameters<typeof reduceApp>[1]) => void = () => undefined;
    function Harness() {
      const [state, dispatch] = useReducer(reduceApp, initialState());
      dispatchApp = dispatch;
      useAppearanceSync(
        useMemo(() => createPreferenceService(host), []),
        appearanceSnapshotOf(state),
        dispatch,
      );
      return null;
    }
    render(<Harness />);
    const remembered = () =>
      host.calls.filter((entry) => entry.method === 'desktop.remember-appearance');
    await waitFor(() =>
      expect(host.calls.some((c) => c.method === 'desktop.skin.list')).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = remembered().length;
    act(() => dispatchApp({ type: 'appearance', appearance: patch as never }));
    await waitFor(() => expect(remembered().length).toBeGreaterThan(before));
    expect(remembered().at(-1)?.params?.[field]).toEqual(Object.values(patch)[0]);
  });
});

/**
 * **同一张壁纸、只改叠加那三格，也要落到盘上。**
 *
 * 那道「和上次推的一样就不推」的闸，皮肤这一格只拼 `skin.id`（用户皮肤带着整张图的
 * data URL，拼进键里就是每次比较都搬几 MB）。而壁纸叠加是**改在同一套皮肤上的**：
 * id 一个字都不变，键因此不变，推送被当成重复跳过——用户拖完滑块屏幕上变了、
 * 盘上一个字没记，重启回到原样，而没有任何一处报错。
 *
 * 这是本仓点过名的那类缺陷（等宽字体、代码字号、动效、字体平滑四格从前就是这样丢的），
 * 只是这一次丢的那一格住在皮肤里。
 */
describe('只改壁纸叠加也要记到盘上', () => {
  it.each([
    ['maskColor', { maskColor: '#112233' }],
    ['maskOpacity', { maskOpacity: 0.3 }],
    ['panelOpacity', { panelOpacity: 0.8 }],
  ] as const)('%s', async (field, patch) => {
    const host = createAppearanceFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'desktop.settings') {
        host.calls.push({ method });
        return { appearance: { scheme: 'dark', skinId: pictured.id } };
      }
      if (method === 'desktop.skin.list') {
        host.calls.push({ method });
        return [pictured];
      }
      if (method === 'desktop.skin.save') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return {};
      }
      return original(method, params);
    };
    let dispatchApp: (action: Parameters<typeof reduceApp>[1]) => void = () => undefined;
    function Harness() {
      const [state, dispatch] = useReducer(reduceApp, initialState());
      dispatchApp = dispatch;
      useAppearanceSync(
        useMemo(() => createPreferenceService(host), []),
        appearanceSnapshotOf(state),
        dispatch,
      );
      return null;
    }
    render(<Harness />);
    const saved = () => host.calls.filter((entry) => entry.method === 'desktop.skin.save');
    await waitFor(() =>
      expect(host.calls.some((c) => c.method === 'desktop.skin.list')).toBe(true),
    );
    act(() => dispatchApp({ type: 'skin', skin: pictured }));
    await waitFor(() => expect(document.body).not.toBeNull());
    const before = saved().length;

    act(() =>
      dispatchApp({
        type: 'skin',
        skin: { ...pictured, heroComposition: patch },
      }),
    );

    await waitFor(() => expect(saved().length).toBeGreaterThan(before));
    expect((saved().at(-1)?.params?.heroComposition as Record<string, unknown>)[field]).toEqual(
      Object.values(patch)[0],
    );
  });
});
