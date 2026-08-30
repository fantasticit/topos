import { createElement, useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { ConfigProvider } from 'antd';
import type { UiAppearance } from './appearance.js';
import { createUiReactRoot } from './react.js';
import { antdTheme } from './antd-theme.js';

export { antdTheme } from './antd-theme.js';

function AppearanceProvider(props: { appearance: UiAppearance | undefined; children?: ReactNode }) {
  const subscribe = useCallback(
    (listener: () => void) => props.appearance?.subscribe(listener) ?? (() => undefined),
    [props.appearance],
  );
  const snapshotOf = useCallback(() => props.appearance?.snapshot(), [props.appearance]);
  const snapshot = useSyncExternalStore(subscribe, snapshotOf);
  return createElement(
    ConfigProvider,
    {
      ...(snapshot === undefined
        ? {}
        : { theme: antdTheme(snapshot.scheme, snapshot.typeSize, false, snapshot.surface) }),
      button: { autoInsertSpace: false },
    },
    props.children,
  );
}

/** 独立根显式接收外观服务；不假定能继承宿主的组件库上下文。 */
export function createUiAntdRoot(
  container: HTMLElement,
  appearance?: UiAppearance,
): ReturnType<typeof createUiReactRoot> {
  const root = createUiReactRoot(container);
  return {
    render: (children) => root.render(createElement(AppearanceProvider, { appearance }, children)),
    unmount: () => root.unmount(),
  };
}
