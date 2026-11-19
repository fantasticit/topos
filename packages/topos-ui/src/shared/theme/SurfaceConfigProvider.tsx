import { illustratedSurface } from '../../illustrated/surface.js';
import '../../illustrated/supplemental.css';
import { ConfigProvider } from 'antd';
import { useLayoutEffect, useMemo, useSyncExternalStore, type ComponentProps } from 'react';

import { antdTheme } from './antd-theme.js';
import type { ColorScheme } from './theme.js';

type ProviderProps = Omit<ComponentProps<typeof ConfigProvider>, 'theme'>;

function hostThemeState(): string {
  const root = document.documentElement;
  return `${root.dataset['scheme'] ?? ''}:${root.dataset['bgImage'] ?? ''}:${root.dataset['themeRequest'] ?? ''}:${root.style.getPropertyValue('--type-size')}:${root.dataset['controlStyle'] ?? ''}`;
}

function subscribeHostTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      'data-scheme',
      'data-bg-image',
      'data-theme-request',
      'data-control-style',
      'style',
    ],
  });
  return () => observer.disconnect();
}

/** 插件 React 根与宿主根分开挂载，主题属性经文档根同步，浮层仍沿用同一 Provider。 */
export function SurfaceConfigProvider(
  props: ProviderProps & { readonly scheme: ColorScheme; readonly typeSize?: number | undefined },
) {
  const { scheme: fallbackScheme, typeSize, ...providerProps } = props;
  const theme = useSurfaceAntdTheme(fallbackScheme, typeSize);
  return <ConfigProvider {...providerProps} theme={theme} />;
}

/** 需要附加品牌 token 的插件也复用同一份实时宿主主题快照。 */
export function useSurfaceAntdTheme(fallbackScheme: ColorScheme, typeSize?: number) {
  const hostState = useSyncExternalStore(subscribeHostTheme, hostThemeState, hostThemeState);
  const [hostScheme, backgroundImage, requestSequence, hostTypeSize, controlStyle] =
    hostState.split(':');
  const scheme = hostScheme === 'dark' || hostScheme === 'light' ? hostScheme : fallbackScheme;
  const wallpaper = backgroundImage === 'on';
  const parsedSize = Number.parseFloat(hostTypeSize ?? '');
  const resolvedSize = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : typeSize;
  useLayoutEffect(() => {
    document.documentElement.dataset['themeCommitted'] =
      `${scheme}:${wallpaper ? 'on' : 'off'}:${requestSequence}`;
  }, [scheme, wallpaper, requestSequence]);
  return useMemo(
    () =>
      antdTheme(
        scheme,
        resolvedSize,
        wallpaper,
        controlStyle === 'illustrated' ? illustratedSurface(scheme) : undefined,
      ),
    [scheme, resolvedSize, wallpaper, controlStyle],
  );
}
