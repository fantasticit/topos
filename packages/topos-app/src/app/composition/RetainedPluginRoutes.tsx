import type { ComponentProps } from 'react';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { RetainedSurfaceFrame, useRetainedSurfaces } from '@/app/routing/surface-retention.js';
import type {
  PluginCatalogRow,
  PluginCatalogSurface,
  PluginConfigEntry,
} from '@/features/capabilities/data/index.js';
import { PluginConfigPage } from './PluginConfigPage.js';
import styles from './workspace-routes.module.css';

type HostProps = Omit<
  ComponentProps<typeof PluginSurfaceHost>,
  'surface' | 'active' | 'visible' | 'onDismiss' | 'onFailure'
>;
type Workspace = Readonly<{ id: string; name: string }> | undefined;

/** 统一键的身份一半：槽位、插件、界面、包摘要。只认 manifest 与目录，不认识具体插件。 */
export function surfaceIdentity(
  scope: string,
  surface: PluginCatalogSurface,
  catalog: readonly PluginCatalogRow[],
): string {
  const digest = catalog.find((plugin) => plugin.id === surface.pluginId)?.digest;
  return JSON.stringify([scope, surface.slot, surface.pluginId, surface.id, digest]);
}

/** 统一键：身份 + 上下文（工作区、会话）。 */
export function surfaceKey(identity: string, workspaceId?: string, contextKey?: string): string {
  return JSON.stringify([identity, workspaceId ?? null, contextKey ?? null]);
}

/**
 * 主窗口插件页（route 槽）：访问过的页面隐藏保留，不按数量、不按时间淘汰；换工作区后旧工作区的
 * 页面仍按它当时的工作区隐藏着，切回直接命中。
 */
export function RetainedRouteSurfaces(props: {
  readonly routes: readonly PluginCatalogSurface[];
  readonly catalog: readonly PluginCatalogRow[];
  readonly route: string;
  readonly workspaceId: string | undefined;
  readonly workspace: Workspace;
  readonly host: HostProps;
}) {
  const candidates = props.routes.map((surface) => {
    const identity = surfaceIdentity('route', surface, props.catalog);
    return {
      key: surfaceKey(identity, props.workspaceId),
      identity,
      value: { surface, workspace: props.workspace },
      transient: props.workspaceId === undefined || props.workspaceId === '',
    };
  });
  const activeKey = candidates.find((candidate) => candidate.value.surface.id === props.route)?.key;
  const retained = useRetainedSurfaces(activeKey, candidates);
  return retained.map((entry) => (
    <RetainedSurfaceFrame key={entry.key} visible={entry.visible} className={styles.retainedRoute}>
      <PluginSurfaceHost
        {...props.host}
        {...(entry.value.workspace === undefined ? {} : { workspace: entry.value.workspace })}
        active
        visible={entry.visible}
        surface={entry.value.surface}
      />
    </RetainedSurfaceFrame>
  ));
}

/**
 * 插件页 → 配置二级页里插件自己的配置界面：同样隐藏保留。只有「插件在运行、声明了配置界面」的
 * 条目进保留层；其余（停用、只有模型一节）由调用方照常渲染。
 */
export function RetainedConfigPages(props: {
  readonly entries: readonly PluginConfigEntry[];
  readonly catalog: readonly PluginCatalogRow[];
  /** 此刻打开的配置页；不在插件页或停在列表时为空。 */
  readonly activePluginId: string | undefined;
  readonly workspaceId: string | undefined;
  readonly workspace: Workspace;
  readonly page: Omit<ComponentProps<typeof PluginConfigPage>, 'entry' | 'host' | 'visible'>;
  readonly host: HostProps;
}) {
  const candidates = props.entries.flatMap((entry) => {
    if (!entry.active || entry.settings === null) {
      return [];
    }
    const identity = surfaceIdentity('plugin-config', entry.settings, props.catalog);
    return [
      {
        key: surfaceKey(identity, props.workspaceId),
        identity,
        value: { entry, workspace: props.workspace },
        transient: props.workspaceId === undefined || props.workspaceId === '',
      },
    ];
  });
  const activeKey = candidates.find(
    (candidate) => candidate.value.entry.pluginId === props.activePluginId,
  )?.key;
  const retained = useRetainedSurfaces(activeKey, candidates);
  return retained.map((item) => (
    <RetainedSurfaceFrame key={item.key} visible={item.visible}>
      <PluginConfigPage
        {...props.page}
        entry={item.value.entry}
        visible={item.visible}
        host={{
          ...props.host,
          ...(item.value.workspace === undefined ? {} : { workspace: item.value.workspace }),
        }}
      />
    </RetainedSurfaceFrame>
  ));
}

/** 这一条配置页是否由保留层渲染（调用方据此决定还要不要自己画）。 */
export function configPageRetained(entry: PluginConfigEntry | undefined): boolean {
  return entry !== undefined && entry.active && entry.settings !== null;
}
