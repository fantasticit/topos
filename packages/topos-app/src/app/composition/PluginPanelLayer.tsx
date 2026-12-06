/**
 * **插件面板**（design §23.15 v2 修订·裁决 ⑦）：插件界面经 `surface.openPanel` 打开**它自己插件**
 * 声明的 `conversation-overlay` 槽界面（`launch: 'surface'`），App 把它画成会话页右侧的抽屉——位置与
 * 外框由平台定，`input` 原样交给面板。别家插件的面板、目录里不在运行的面板、普通工作栏观察面一律
 * 打不开；换会话即收起，插件停用即撤下。
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  SurfaceOwnRoutesContext,
  SurfacePanelContext,
} from '@/app/routing/plugin-surface-panel-context.js';
import {
  pluginConfigEntries,
  pluginConfigTargets,
  pluginConfigIdOf,
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import type { AppAction } from './app-state.js';
import { MODEL_SETTINGS_HANDLE } from './use-surface-navigation.js';
import { AppDrawer } from '@/shared/ui/AppOverlay.js';

interface PanelBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface OpenPanel {
  readonly pluginId: string;
  readonly surfaceId: string;
  readonly input: Readonly<Record<string, unknown>>;
  /** 每次打开都换一份，好让同一块面板以新的参数重新连上。 */
  readonly generation: number;
}

/** 目录里这一块是不是「调用方插件自己的、只由界面打开的面板」，且此刻在运行。 */
export function panelSurfaceOf(
  catalog: readonly PluginCatalogRow[],
  pluginId: string,
  surfaceId: string,
) {
  return activeCatalogSurfaces(catalog, 'conversation-overlay').find(
    (surface) =>
      surface.pluginId === pluginId && surface.id === surfaceId && surface.launch === 'surface',
  );
}

/**
 * 调用方插件自己的页面句柄（route 槽、在运行）：会话页里的插件界面只跳得到它们，别家的页面不在里面，
 * 伪造的句柄打不开。另带平台自有的「设置 → 模型」（`configureModel`），与页面导航同一个句柄。
 */
export function ownRoutesOf(
  catalog: readonly PluginCatalogRow[],
  pluginId: string,
  onOpenRoute: (surfaceId: string) => void,
  onOpenPluginConfig?: ((pluginId: string) => void) | undefined,
  onOpenModelSettings?: (() => void) | undefined,
) {
  const routes = activeCatalogSurfaces(catalog, 'route').filter(
    (surface) => surface.pluginId === pluginId,
  );
  const configs = pluginConfigEntries(
    catalog.filter((row) => row.id === pluginId),
    [],
  );
  const configTargets =
    onOpenPluginConfig === undefined
      ? {}
      : pluginConfigTargets(configs.filter((entry) => entry.active));
  const targets: Readonly<Record<string, string>> = {
    ...(onOpenModelSettings === undefined ? {} : { configureModel: MODEL_SETTINGS_HANDLE }),
    ...configTargets,
    ...Object.fromEntries(
      routes.map((surface) => [surface.id, `plugin-route:${pluginId}:${surface.id}`]),
    ),
  };
  return {
    targets,
    open(handle: string) {
      if (handle === MODEL_SETTINGS_HANDLE) {
        onOpenModelSettings?.();
        return;
      }
      if (Object.values(configTargets).includes(handle)) {
        const id = pluginConfigIdOf(handle);
        if (id !== null) {
          onOpenPluginConfig?.(id);
        }
        return;
      }
      const target = routes.find((surface) => targets[surface.id] === handle);
      if (target !== undefined) {
        onOpenRoute(target.id);
      }
    },
  };
}

export function PluginPanelLayer(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: PanelBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly conversation?:
    | Readonly<{ sessionId: string; title: string; pulse: number; phase?: string | undefined }>
    | undefined;
  readonly children: ReactNode;
  /** 跳到某个插件页面（route 槽界面的标识）；会话页里的插件界面只拿得到自己插件的那几个。 */
  readonly onOpenPluginConfig?: ((pluginId: string) => void) | undefined;
  readonly onOpenModelSettings?: (() => void) | undefined;
  readonly onOpenRoute?: ((surfaceId: string) => void) | undefined;
}) {
  const [panel, setPanel] = useState<OpenPanel | null>(null);
  const [report, setReport] = useState<SurfaceReport>({});
  const sessionId = props.conversation?.sessionId;
  useEffect(() => {
    setPanel(null);
  }, [sessionId]);
  const { catalog } = props;
  const open = useCallback(
    (pluginId: string, surfaceId: string, input: Readonly<Record<string, unknown>>) => {
      if (panelSurfaceOf(catalog, pluginId, surfaceId) === undefined) {
        return false;
      }
      setReport({});
      setPanel((previous) => ({
        pluginId,
        surfaceId,
        input,
        generation: (previous?.generation ?? 0) + 1,
      }));
      return true;
    },
    [catalog],
  );
  const surface = useMemo(
    () => (panel === null ? undefined : panelSurfaceOf(catalog, panel.pluginId, panel.surfaceId)),
    [catalog, panel],
  );
  const { onOpenRoute, onOpenPluginConfig, onOpenModelSettings } = props;
  const ownRoutes = useCallback(
    (pluginId: string) =>
      onOpenRoute === undefined
        ? undefined
        : ownRoutesOf(catalog, pluginId, onOpenRoute, onOpenPluginConfig, onOpenModelSettings),
    [catalog, onOpenRoute, onOpenPluginConfig, onOpenModelSettings],
  );
  return (
    <SurfaceOwnRoutesContext.Provider value={ownRoutes}>
      <SurfacePanelContext.Provider value={open}>
        {props.children}
        {panel === null || surface === undefined || props.bridge === undefined ? null : (
          <AppDrawer
            open
            size="large"
            title={report.label ?? surface.title}
            styles={{
              wrapper: { maxWidth: '100vw' },
              header: { padding: '16px 24px' },
              body: { padding: 24 },
            }}
            destroyOnHidden
            onClose={() => setPanel(null)}
          >
            <div data-plugin-panel={surface.id} style={{ height: '100%' }}>
              <PluginSurfaceHost
                key={panel.generation}
                active
                appearance={props.appearance}
                bridge={props.bridge}
                {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
                panelInput={panel.input}
                onReport={(next) => setReport((previous) => ({ ...previous, ...next }))}
                onDismiss={() => {
                  setPanel(null);
                  return true;
                }}
                surface={surface}
              />
            </div>
          </AppDrawer>
        )}
      </SurfacePanelContext.Provider>
    </SurfaceOwnRoutesContext.Provider>
  );
}

/** 组合根只传会话事实（与 `pluginComposerAddonsOf` 同形）。 */
export function panelLayerPropsOf(
  dispatch: (action: AppAction) => void,
  appearance: AppearancePlatformPort,
  bridge: PanelBridge | undefined,
  catalog: readonly PluginCatalogRow[],
  current:
    | { readonly sessionId: string; readonly title?: string | undefined; readonly phase: string }
    | undefined,
) {
  return {
    onOpenRoute: (route: string) => dispatch({ type: 'route', route }),
    onOpenPluginConfig: (pluginId: string) => dispatch({ type: 'open-plugin-config', pluginId }),
    onOpenModelSettings: () => dispatch({ type: 'open-settings', pane: 'model' }),
    appearance,
    catalog,
    ...(bridge === undefined ? {} : { bridge }),
    ...(current === undefined
      ? {}
      : {
          conversation: {
            sessionId: current.sessionId,
            title: current.title ?? '',
            pulse: 0,
            phase: current.phase,
          },
        }),
  };
}
