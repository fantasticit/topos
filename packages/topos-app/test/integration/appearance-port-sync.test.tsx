import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useReducer } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { useAppearanceSurfacePort } from '@/app/composition/use-appearance-surface-port.js';
import { appearanceSnapshotOf } from '@/app/composition/use-workspace-appearance.js';
import { useAppearanceSync } from '@/features/preferences/application/use-appearance-sync.js';
import { createPreferenceService } from '@/features/preferences/data/preferences-service.js';
import type { AppearanceSnapshot } from '@/features/preferences/model/preferences-state.js';
import type { PreferenceService } from '@/features/preferences/model/preferences-service.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

describe('外观设置与状态同步共用落盘顺序', () => {
  it('较早发起的自动写入不能晚于设置页写入完成', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const calls: string[] = [];
    let saved = '';
    const host: HostBridge = {
      call: async (method, params) => {
        if (method !== 'desktop.remember-appearance') {
          return {};
        }
        const scheme = String(params?.scheme);
        calls.push(scheme);
        if (calls.length === 1) {
          await firstGate;
        }
        saved = scheme;
        return {};
      },
      attach: () => undefined,
      subscribe: () => () => undefined,
      close: () => undefined,
      closed: Promise.resolve(),
    };
    const service = createPreferenceService(host);
    expect(service).toBeDefined();
    const state = initialState();
    const oldWrite = service!.pushAppearance(
      appearanceSnapshotOf(reduceApp(state, { type: 'scheme', scheme: 'dark' })),
    );
    const newWrite = service!.pushAppearance(appearanceSnapshotOf(state));
    await waitFor(() => expect(calls).toEqual(['dark']));
    releaseFirst();
    await Promise.all([oldWrite, newWrite]);
    expect(calls).toEqual(['dark', 'light']);
    expect(saved).toBe('light');
  });

  it('设置页已写盘的状态不再由同步 hook 发出回声', async () => {
    const calls: AppearanceSnapshot[] = [];
    let saved: AppearanceSnapshot | undefined;
    const service: PreferenceService = {
      pullAppearance: async () => ({ listed: [] }),
      adoptAppearance: async () => ({ listed: [] }),
      subscribe: () => () => undefined,
      pushAppearance: async (snapshot) => {
        calls.push(snapshot);
        saved = snapshot;
      },
    };
    let apply!: (value: Readonly<Record<string, unknown>>) => Promise<unknown>;
    let change!: (scheme: 'light' | 'dark', typeSize: number) => void;

    function Harness() {
      const [state, dispatch] = useReducer(reduceApp, initialState());
      const ready = useAppearanceSync(service, appearanceSnapshotOf(state), dispatch);
      const port = useAppearanceSurfacePort(state, dispatch, service);
      apply = port.applyTheme;
      change = (scheme, typeSize) => {
        dispatch({ type: 'scheme', scheme });
        dispatch({ type: 'appearance', appearance: { typeSize } });
      };
      return <span data-scheme={state.scheme} data-ready={ready} />;
    }

    render(<Harness />);
    await waitFor(() =>
      expect(document.querySelector('[data-scheme]')?.getAttribute('data-ready')).toBe('true'),
    );
    await act(async () => {
      await apply({ unknown: 'ignored' });
    });
    expect(calls).toHaveLength(0);
    await act(async () => {
      await apply({ scheme: 'dark' });
    });
    expect(calls).toHaveLength(1);
    await act(async () => {
      await apply({ scheme: 'light' });
    });
    expect(calls).toHaveLength(2);
    expect(saved?.scheme).toBe('light');
    expect(document.querySelector('[data-scheme]')?.getAttribute('data-scheme')).toBe('light');

    // A 已写盘，但同一轮提交只渲染 B：A 的回声标记必须失效。
    await act(async () => {
      await apply({ scheme: 'dark' });
      change('light', initialState().typeSize + 1);
    });
    await waitFor(() => expect(saved?.scheme).toBe('light'));
    const beforeReturn = calls.length;
    await act(async () => {
      change('dark', initialState().typeSize);
    });
    await waitFor(() => expect(calls.length).toBeGreaterThan(beforeReturn));
    expect(saved?.scheme).toBe('dark');

    // surface 保留旧端口期间，快捷键先改字号；旧端口不能把新字号写回旧值。
    const oldApply = apply;
    await act(async () => {
      change('dark', initialState().typeSize + 2);
    });
    await waitFor(() => expect(saved?.typeSize).toBe(initialState().typeSize + 2));
    await act(async () => {
      await oldApply({ scheme: 'dark' });
    });
    expect(saved?.typeSize).toBe(initialState().typeSize + 2);
  });
});
