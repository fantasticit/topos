/**
 * **外观没变，antd 的配置就不许变。**
 *
 * ## 根因
 *
 * `ConfigProvider` 按浅比较判断配置变没变。`theme` 从前是每次渲染现算的新对象
 * （`surface` 也是），`button` 是 JSX 里现写的字面量——于是根组件每收一帧，全应用每一个
 * antd 组件的上下文都失效，连 `memo` 过的子树也拦不住，还要把 cssinjs 的 token 重算一遍。
 * 实测侧栏展开 1000 条任务时，这一项占每帧的一半以上。
 *
 * ## 判据
 *
 * 一个 `memo` 过、只读 antd 配置的子组件：外观没变时，父组件怎么重渲它都不重画。
 */
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { memo, useContext, useState } from 'react';
import { afterEach, expect, it } from 'vitest';

import { AppProviders } from '@/app/composition/AppProviders.js';
import { initialState, type AppState } from '@/app/composition/app-state.js';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance.js';
import { useFolderPicker } from '@/shared/ui/FolderPickerProvider.js';
import { useSurfaceAppearanceIntent } from '@/app/routing/surface-appearance-intent.js';

afterEach(cleanup);

it('应用状态先于根节点同步时，界面宿主仍能读取新的目标外观', () => {
  const seen: Array<ReturnType<typeof useSurfaceAppearanceIntent>> = [];
  function Reader() {
    seen.push(useSurfaceAppearanceIntent());
    return null;
  }
  const props = {
    typeSize: 14,
    surface: initialSurface(),
    bridge: undefined,
    workspaceService: undefined,
    avatars: EMPTY_AVATARS,
  };
  document.documentElement.dataset.scheme = 'dark';
  const view = render(
    <AppProviders {...props} scheme="dark" wallpaper>
      <Reader />
    </AppProviders>,
  );
  view.rerender(
    <AppProviders {...props} scheme="light" wallpaper={false}>
      <Reader />
    </AppProviders>,
  );
  expect(seen.at(-1)).toEqual({ scheme: 'light', backgroundImage: 'off' });
  expect(document.documentElement.dataset.scheme).toBe('dark');
  delete document.documentElement.dataset.scheme;
});

it('界面状态换了新对象、外观各格没变时，surface 还是同一个', () => {
  const state = initialState();
  const { result, rerender } = renderHook(({ current }) => useWorkspaceAppearance(current), {
    initialProps: { current: state },
  });
  const first = result.current.surface;
  rerender({ current: { ...state, currentSessionId: 'another' } as AppState });
  expect(result.current.surface).toBe(first);
});

it('外观没变时，antd 配置的消费者不随父组件重渲', () => {
  const surface = initialSurface();
  let consumerRenders = 0;
  const Consumer = memo(function Consumer() {
    useContext(ConfigProvider.ConfigContext);
    consumerRenders += 1;
    return null;
  });
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return (
      <AppProviders
        scheme="light"
        typeSize={14}
        wallpaper={false}
        surface={surface}
        bridge={undefined}
        workspaceService={undefined}
        avatars={EMPTY_AVATARS}
      >
        <div data-tick={tick}>
          <Consumer />
        </div>
      </AppProviders>
    );
  }
  render(<Parent />);
  consumerRenders = 0;
  act(() => bump());
  act(() => bump());
  expect(consumerRenders).toBe(0);
});

it('桌面壳里，选目录的上下文不随父组件重渲换身份', () => {
  const globals = window as unknown as { __TOPOS_PICK_FOLDER?: unknown };
  globals.__TOPOS_PICK_FOLDER = async () => undefined;
  const surface = initialSurface();
  let consumerRenders = 0;
  const Consumer = memo(function Consumer() {
    useFolderPicker();
    consumerRenders += 1;
    return null;
  });
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return (
      <AppProviders
        scheme="light"
        typeSize={14}
        wallpaper={false}
        surface={surface}
        bridge={undefined}
        workspaceService={undefined}
        avatars={EMPTY_AVATARS}
      >
        <div data-tick={tick}>
          <Consumer />
        </div>
      </AppProviders>
    );
  }
  try {
    render(<Parent />);
    consumerRenders = 0;
    act(() => bump());
    expect(consumerRenders).toBe(0);
  } finally {
    delete globals.__TOPOS_PICK_FOLDER;
  }
});

const EMPTY_AVATARS = new Map();

function initialSurface() {
  const { result } = renderHook(() => useWorkspaceAppearance(initialState()));
  return result.current.surface;
}
