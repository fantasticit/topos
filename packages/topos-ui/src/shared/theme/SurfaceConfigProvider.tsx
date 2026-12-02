import { themePopupContainer } from './theme-popup-container.js';
import { illustratedSurface } from '../../illustrated/surface.js';
import '../../illustrated/supplemental.css';
import { ConfigProvider } from 'antd';
import { useLayoutEffect, useMemo, useSyncExternalStore, type ComponentProps } from 'react';

import { antdTheme } from './antd-theme.js';
import {
  surfaceOf,
  designRolesOf,
  type DesignRoles,
  type ColorScheme,
  type Surface,
} from './theme.js';

type ProviderProps = Omit<ComponentProps<typeof ConfigProvider>, 'theme'>;

export { themePopupContainer } from './theme-popup-container.js';
export const SURFACE_BUTTON_CONFIG = { autoInsertSpace: false } as const;

const DESIGN_ROLE_NAMES = Object.keys(designRolesOf('light'));

const SURFACE_CHANNELS = [
  'background',
  'foreground',
  'muted',
  'accent',
  'card',
  'border',
  'brand',
  'subtle',
] as const;

function hostThemeState(): string {
  const root = document.documentElement;
  return `${root.dataset['scheme'] ?? ''}:${root.dataset['bgImage'] ?? ''}:${root.dataset['themeRequest'] ?? ''}:${root.style.getPropertyValue('--type-size')}:${root.dataset['controlStyle'] ?? ''}:${root.style.cssText}:${root.dataset['reducedTransparency'] ?? ''}`;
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
      'data-reduced-transparency',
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
  const button = useMemo(
    () => ({ ...SURFACE_BUTTON_CONFIG, ...providerProps.button }),
    [providerProps.button],
  );
  return (
    <ConfigProvider
      getPopupContainer={themePopupContainer}
      {...providerProps}
      button={button}
      theme={theme}
    />
  );
}

/** 需要附加品牌 token 的插件也复用同一份实时宿主主题快照。 */
export function useSurfaceAntdTheme(
  fallbackScheme: ColorScheme,
  typeSize?: number,
  surface?: Surface,
  wallpaperOverride?: boolean,
) {
  const hostState = useSyncExternalStore(subscribeHostTheme, hostThemeState, hostThemeState);
  const [hostScheme, backgroundImage, requestSequence, hostTypeSize, controlStyle] =
    hostState.split(':');
  const currentScheme =
    hostScheme === 'dark' || hostScheme === 'light' ? hostScheme : fallbackScheme;
  const scheme = wallpaperOverride !== undefined ? fallbackScheme : currentScheme;
  const wallpaper = wallpaperOverride ?? backgroundImage === 'on';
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
        surface ??
          (controlStyle === 'illustrated' ? illustratedSurface(scheme) : documentSurface(scheme)),
      ),
    [scheme, resolvedSize, wallpaper, controlStyle, hostState, surface],
  );
}

/** 公开语义通道在隔离根已同步，浮层与控件使用同一份可解析的颜色。 */
function documentSurface(scheme: ColorScheme): Surface {
  const fallback = surfaceOf(scheme);
  const style = getComputedStyle(document.documentElement);
  const channels = Object.fromEntries(
    SURFACE_CHANNELS.map((role) => {
      const channel = style.getPropertyValue(`--${role}`).trim();
      return [role, channel === '' ? fallback[role] : `hsl(${channel})`];
    }),
  ) as Pick<Surface, (typeof SURFACE_CHANNELS)[number]>;
  const designRoles = Object.fromEntries(
    DESIGN_ROLE_NAMES.map((name) => [
      name,
      style.getPropertyValue(`--${name}`).trim() ||
        fallback.designRoles?.[name as keyof DesignRoles],
    ]),
  ) as DesignRoles;
  const custom = document.documentElement.style.getPropertyValue('--brand') !== '';
  const base: Surface = custom
    ? { ...channels, fill: fallback.fill, fillHover: fallback.fillHover }
    : fallback;
  return {
    ...base,
    ...channels,
    designRoles,
    solidCard: style.getPropertyValue('--surface-solid').trim() || channels.card,
  };
}
