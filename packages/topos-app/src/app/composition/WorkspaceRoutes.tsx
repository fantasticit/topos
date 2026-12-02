import { resourceCollectionModesOf } from './resource-collection-navigation.js';
import { useTaskRuntime } from '@/features/conversation/index.js';
import { useEffect, useMemo, useRef } from 'react';
import { WorkspaceCenter } from '@/features/workspaces/index.js';
import { DisabledRouteState } from '../routing/PluginSurfaceHost.js';
import type { HostBridge } from '@topos/ui/rpc.js';
import { connectorHandlers } from '@/app/composition/app-flows.js';
import type { AppState } from '@/app/composition/app-state.js';
import { type AppAction } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import {
  type PluginCommandListing,
  type PluginCommandsRead,
} from '@/features/capabilities/model/index.js';
import { LazyPluginsPane } from '@/app/composition/lazy-routes.js';
import { PluginConfigPage } from '@/app/composition/PluginConfigPage.js';
import { useSurfaceNavigation } from '@/app/composition/use-surface-navigation.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import { type LaunchpadAsset } from '@/features/launchpad/model/index.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import {
  activeCatalogSurfaces,
  pluginConfigEntries,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { SummonRef } from '@topos/core/protocol';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  configPageRetained,
  RetainedConfigPages,
  RetainedRouteSurfaces,
} from './RetainedPluginRoutes.js';
interface WorkspaceRoutesProps {
  navigate: (
    location: import('@/app/shell/use-navigation-history.js').NavigationLocation,
  ) => Promise<boolean>;
  appearance?: AppearancePlatformPort | undefined;
  bridge?: HostBridge | undefined;
  onCompose: (text: string) => void;
  actions?: HostActions | undefined;
  workspaces: readonly ListedWorkspace[];
  onSelectWorkspace: (workspaceId: string) => void;
  /**
   * 「允许锁屏运行」此刻开着吗，以及怎么改它——原样交给插件页面
   * （某些插件 Surface 也会消费这一格，与设置里那一行是同一个偏好）。
   */
  keepAwake?: boolean | undefined;
  onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  experts: readonly ListedAsset[];
  capabilities: readonly CapabilityRow[];
  pluginCatalog?: readonly PluginCatalogRow[] | undefined;
  models: readonly ListedModel[];
  pluginCommands: PluginCommandListing;
  pluginCommandsRead?: PluginCommandsRead | undefined;
  /** 插件页错误提示里的「重试」。不依赖已打开的工作区：命令表是进程级的。 */
  onRetryPluginCommands?: (() => Promise<void>) | undefined;
  dispatch: (action: AppAction) => void;
  summon?: SummonPort | undefined;
  onCreateConversation?: ((ref: SummonRef | undefined, prompt: string) => void) | undefined;
  onSubmitCollaboration?: ((ref: SummonRef, prompt: string) => void) | undefined;
  assets: readonly LaunchpadAsset[];
  state: AppState;
}
export function WorkspaceRoutes(props: WorkspaceRoutesProps) {
  const runtime = useTaskRuntime();
  const { state, dispatch } = props;
  const shared = useSurfaceShared(props);
  const catalog = props.pluginCatalog ?? [];
  const catalogRoutes = activeCatalogSurfaces(catalog, 'route');
  const currentWorkspace = props.workspaces.find((workspace) => workspace.id === state.workspaceId);
  const pluginPage = state.route === 'plugins';
  const configEntries = useMemo(
    () => pluginConfigEntries(props.pluginCatalog ?? [], props.capabilities),
    [props.pluginCatalog, props.capabilities],
  );
  const configEntry =
    state.pluginConfig === undefined
      ? undefined
      : configEntries.find((entry) => entry.pluginId === state.pluginConfig?.pluginId);
  const lastConfigRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (state.pluginConfig !== undefined) {
      lastConfigRef.current = state.pluginConfig.pluginId;
    } else if (!pluginPage) {
      lastConfigRef.current = undefined;
    }
  }, [state.pluginConfig, pluginPage]);
  const navigation = useSurfaceNavigation({ routes: catalogRoutes, configEntries, dispatch });
  const host = hostPropsOf(props, shared, navigation, currentWorkspace);
  const workspace =
    currentWorkspace === undefined
      ? undefined
      : { id: currentWorkspace.id, name: currentWorkspace.name };
  const configPage = {
    models: props.models,
    onSetModel: connectorHandlers(props.actions).onSetCapabilityModel,
    onBack: () => dispatch({ type: 'close-plugin-config' }),
  };
  return (
    <>
      {state.route === 'workspaces' ? (
        <WorkspaceCenter runtime={{ ...runtime, connected: runtime.bridge !== undefined }} />
      ) : null}
      <RetainedConfigPages
        entries={configEntries}
        catalog={catalog}
        activePluginId={
          pluginPage && state.overlay !== 'settings' ? configEntry?.pluginId : undefined
        }
        workspaceId={state.workspaceId}
        workspace={workspace}
        page={configPage}
        host={host}
      />
      {pluginPage && configEntry !== undefined && !configPageRetained(configEntry) ? (
        <PluginConfigPage
          entry={configEntry}
          models={props.models}
          onSetModel={connectorHandlers(props.actions).onSetCapabilityModel}
          host={host}
          visible={state.overlay !== 'settings'}
          onBack={() => dispatch({ type: 'close-plugin-config' })}
        />
      ) : null}
      {pluginPage ? (
        <section
          hidden={configEntry !== undefined}
          inert={configEntry !== undefined}
          style={{ height: '100%', minHeight: 0 }}
        >
          <LazyPluginsPane
            key="plugins"
            bridge={props.bridge}
            modes={resourceCollectionModesOf(catalogRoutes)}
            onMode={(route) => dispatch({ type: 'route', route })}
            page="plugins"
            restoreFocusTo={lastConfigRef.current}
            capabilities={props.capabilities}
            {...(props.pluginCatalog === undefined ? {} : { pluginCatalog: props.pluginCatalog })}
            onOpenPluginConfig={(pluginId) => dispatch({ type: 'open-plugin-config', pluginId })}
            /* 卡片上的模型摘要读这份清单；指派在配置二级页的「模型」一节里完成。 */
            models={props.models}
            /*
             * **没生效的那些命令摆在插件页上。** 用户装了插件、命令
             * 没出现，他会来这一页找答案——把答案放在他不会去的地方
             * 等于没放。
             */
            commandRejections={props.pluginCommands.rejected}
            pluginCommandsRead={props.pluginCommandsRead}
            onRetryPluginCommands={props.onRetryPluginCommands}
            {...connectorHandlers(props.actions)}
          />
        </section>
      ) : null}
      {disabledRouteOf(props.pluginCatalog ?? [], state.route, catalogRoutes) ===
      undefined ? null : (
        <DisabledRouteState
          title={disabledRouteOf(props.pluginCatalog ?? [], state.route, catalogRoutes) ?? ''}
          onOpenPlugins={() => dispatch({ type: 'route', route: 'plugins' })}
        />
      )}
      <RetainedRouteSurfaces
        routes={catalogRoutes}
        catalog={catalog}
        route={state.route}
        workspaceId={state.workspaceId}
        workspace={workspace}
        host={host}
      />
    </>
  );
}

/**
 * 交给每一个由平台挂载的插件界面（route 页与配置二级页）的那一整套平台端口：两处同一份，
 * 迁槽后配置界面拿到的东西与它做 route 页时一模一样。
 */
function hostPropsOf(
  props: WorkspaceRoutesProps,
  shared: { readonly summons: readonly unknown[] },
  navigation: ReturnType<typeof useSurfaceNavigation>,
  currentWorkspace: ListedWorkspace | undefined,
) {
  const { state } = props;
  const openConversation = (workspaceId: string, sessionId: string) => {
    return props.navigate({ route: 'transcript', workspaceId, sessionId }).then((accepted) => {
      if (!accepted) {
        throw new DOMException('已取消打开对话。', 'AbortError');
      }
    });
  };
  return {
    appearance: props.appearance,
    assets: props.assets,
    bridge: props.bridge,
    keepAwake: props.keepAwake ?? false,
    models: props.models,
    navigation,
    onCompose: props.onCompose,
    onConversation: openConversation,
    onOpenConversationById: openConversation,
    ...(props.onCreateConversation === undefined
      ? {}
      : { onCreateConversation: props.onCreateConversation }),
    onSaveKeepAwake: props.onSaveKeepAwake,
    onWorkspace: props.onSelectWorkspace,
    summons: shared.summons,
    workspaces: props.workspaces.map((workspace) => ({ id: workspace.id, name: workspace.name })),
    conversations: state.sessions.map((session) => ({
      workspaceId: session.workspaceId,
      sessionId: session.sessionId,
      ...(session.preview === undefined ? {} : { title: session.preview }),
    })),
    ...(currentWorkspace === undefined
      ? {}
      : { workspace: { id: currentWorkspace.id, name: currentWorkspace.name } }),
  };
}

/**
 * 三个插件页共用的那几样，**算一次、按真正的依赖记住**。
 *
 * 它们从前写在 `PLUGIN_SURFACES.map` 的循环体里：根组件每收一帧，会话清单与
 * Agent、小队列表就各算三遍，而三页里通常只有一页在前台、另外两页第一行就
 * `return null`。
 *
 * **这里从前还算一份「文件候选」**（每个文件跑一遍正则），唯一的消费者是「项目群聊」
 * 那个输入区；那一屏撤了之后它一并撤掉（`topos-agent-ia` D4）。
 */
function useSurfaceShared(props: WorkspaceRoutesProps) {
  const { state, summon } = props;
  const summons = useMemo(
    () => [...(summon?.experts ?? []), ...(summon?.groups ?? [])],
    [summon?.experts, summon?.groups],
  );
  const summoned = summon?.summoned;
  const sessions = useMemo(
    () =>
      state.sessions.map((session) =>
        session.sessionId === state.currentSessionId && summoned != null
          ? { ...session, summon: summoned }
          : session,
      ),
    [state.sessions, state.currentSessionId, summoned],
  );
  return { summons, sessions };
}

/**
 * 当前路由是不是一个**此刻不在运行**的插件 route 槽界面：是就答它的标题（停用说明用），
 * 否则 `undefined`。正在运行的界面由下面的承载器自己画，这里不插手。
 */
function disabledRouteOf(
  catalog: readonly PluginCatalogRow[],
  route: string,
  running: readonly { readonly id: string }[],
): string | undefined {
  if (running.some((surface) => surface.id === route)) {
    return undefined;
  }
  for (const plugin of catalog) {
    const surface = plugin.surfaces.find((one) => one.slot === 'route' && one.id === route);
    if (surface !== undefined) {
      return surface.title;
    }
  }
  return undefined;
}
