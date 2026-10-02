import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';

const catalogs = new WeakMap<ToposHost, readonly PluginRuntimeCatalogEntry[]>();

export function pluginCatalogOf(host: ToposHost): readonly PluginRuntimeCatalogEntry[] {
  return catalogs.get(host) ?? [];
}

/** 由组合根在构造 Host 后安装；目录不进入领域宿主自身的状态模型。 */
export function installPluginCatalog(
  host: ToposHost,
  catalog: readonly PluginRuntimeCatalogEntry[],
): void {
  catalogs.set(host, catalog);
}

export interface PluginCatalogSurfaceRow {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly slot:
    'route' | 'settings' | 'transcript-card' | 'composer-addon' | 'conversation-overlay';
  readonly layout: 'page' | 'workspace' | 'panel' | 'inline';
  readonly lifecycle: 'runtime' | 'management';
  readonly conversationVisibility?: 'all' | 'pinned' | undefined;
}

export interface PluginCatalogRow {
  readonly id: string;
  readonly version: string;
  readonly digest: string;
  readonly source: PluginRuntimeCatalogEntry['source'];
  readonly state: PluginRuntimeCatalogEntry['state'];
  readonly capability: {
    readonly title: string;
    readonly description: string;
    readonly icon: Readonly<Record<string, unknown>> | null;
  };
  readonly controls: readonly string[];
  readonly surfaces: readonly PluginCatalogSurfaceRow[];
}

/** 只投影跨进程所需的静态元数据；包路径与可执行入口永不发给 App。 */
export function listPluginCatalog(host: ToposHost): readonly PluginCatalogRow[] {
  return Object.freeze(
    pluginCatalogOf(host).map((entry) =>
      Object.freeze({
        id: entry.manifest.id,
        version: entry.manifest.version,
        digest: entry.digest,
        source: entry.source,
        state: entry.state,
        capability: Object.freeze({
          title: entry.manifest.capability.title,
          description: entry.manifest.capability.description,
          icon: entry.manifest.capability.icon ?? null,
        }),
        controls: Object.freeze([...entry.manifest.declares.controls]),
        surfaces: Object.freeze(
          entry.manifest.declares.surfaces.map(({ entry: _entry, ...surface }) =>
            Object.freeze(surface),
          ),
        ),
      }),
    ),
  );
}
