import { createContext, useContext, useMemo, type ReactNode } from 'react';

export interface SurfaceAppearanceIntent {
  readonly scheme: 'light' | 'dark';
  readonly backgroundImage: 'on' | 'off';
}

const Context = createContext<SurfaceAppearanceIntent | null>(null);

/** 应用状态中的目标外观；独立预览没有提供者时仍以文档根节点为准。 */
export function SurfaceAppearanceIntentProvider(props: {
  readonly value: SurfaceAppearanceIntent;
  readonly children: ReactNode;
}) {
  const value = useMemo(
    () => ({ scheme: props.value.scheme, backgroundImage: props.value.backgroundImage }),
    [props.value.scheme, props.value.backgroundImage],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

export function useSurfaceAppearanceIntent(): SurfaceAppearanceIntent | null {
  return useContext(Context);
}
