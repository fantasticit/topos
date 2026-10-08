import type { HostBridge } from '@/platform/host/host-bridge.js';

const STATES = [
  'discovered',
  'approval-required',
  'disabled',
  'activating',
  'active',
  'incompatible',
  'migration-pending',
  'unavailable',
  'degraded',
  'failed',
  'draining',
  'disabled-with-leaks',
] as const;
/** 插件来源只剩随应用发布这一种（design §23.2）；其它来源的行整条丢掉，不画展示分支。 */
const SOURCES = ['bundled'] as const;
const SLOTS = [
  'route',
  'settings',
  'transcript-card',
  'composer-addon',
  'conversation-overlay',
  'input-request',
] as const;
const LAYOUTS = ['page', 'workspace', 'panel', 'inline'] as const;
const LIFECYCLES = ['runtime', 'management'] as const;

type PluginCatalogState = (typeof STATES)[number];
type PluginCatalogSource = (typeof SOURCES)[number];
export type PluginCatalogSlot = (typeof SLOTS)[number];
type PluginCatalogLayout = (typeof LAYOUTS)[number];
type PluginCatalogLifecycle = (typeof LIFECYCLES)[number];
export type PluginCatalogSettingsPlacement = 'plugin' | 'diagnostics';

export interface PluginCatalogSurface {
  readonly pluginId: string;
  readonly pluginState: PluginCatalogState;
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly slot: PluginCatalogSlot;
  readonly layout: PluginCatalogLayout;
  readonly lifecycle: PluginCatalogLifecycle;
  readonly conversationVisibility?: 'all' | 'pinned' | undefined;
  readonly settingsPlacement?: PluginCatalogSettingsPlacement | undefined;
}

export interface PluginCatalogRow {
  readonly id: string;
  readonly version: string;
  readonly digest: string;
  readonly source: PluginCatalogSource;
  readonly state: PluginCatalogState;
  readonly capability: {
    readonly title: string;
    readonly description: string;
    readonly icon: Readonly<Record<string, unknown>> | null;
  };
  readonly controls?: readonly string[] | undefined;
  readonly surfaces: readonly PluginCatalogSurface[];
}

function memberOf<const T extends readonly string[]>(value: unknown, values: T): T[number] | null {
  return typeof value === 'string' && values.includes(value) ? (value as T[number]) : null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function surfaceOf(
  value: unknown,
  pluginId: string,
  pluginState: PluginCatalogState,
): PluginCatalogSurface | null {
  const row = recordOf(value);
  if (row === null) {
    return null;
  }
  const slot = memberOf(row.slot, SLOTS);
  const layout = memberOf(row.layout, LAYOUTS);
  const lifecycle = memberOf(row.lifecycle, LIFECYCLES);
  if (
    typeof row.id !== 'string' ||
    typeof row.title !== 'string' ||
    typeof row.icon !== 'string' ||
    slot === null ||
    layout === null ||
    lifecycle === null
  ) {
    return null;
  }
  return {
    pluginId,
    pluginState,
    id: row.id,
    title: row.title,
    icon: row.icon,
    slot,
    layout,
    lifecycle,
    conversationVisibility:
      slot === 'conversation-overlay' && row.conversationVisibility === 'pinned' ? 'pinned' : 'all',
    ...(slot === 'settings' && row.settingsPlacement === 'diagnostics'
      ? { settingsPlacement: 'diagnostics' as const }
      : {}),
  };
}

function catalogRowOf(value: unknown): PluginCatalogRow | null {
  const row = recordOf(value);
  const capability = recordOf(row?.capability);
  const state = memberOf(row?.state, STATES);
  const source = memberOf(row?.source, SOURCES);
  if (
    row === null ||
    capability === null ||
    typeof row.id !== 'string' ||
    typeof row.version !== 'string' ||
    typeof row.digest !== 'string' ||
    typeof capability.title !== 'string' ||
    typeof capability.description !== 'string' ||
    state === null ||
    source === null
  ) {
    return null;
  }
  const surfaces = (Array.isArray(row.surfaces) ? row.surfaces : []).flatMap((surface) => {
    const parsed = surfaceOf(surface, row.id as string, state);
    return parsed === null ? [] : [parsed];
  });
  const controls = (Array.isArray(row.controls) ? row.controls : []).filter(
    (control): control is string => typeof control === 'string',
  );
  return {
    id: row.id,
    version: row.version,
    digest: row.digest,
    source,
    state,
    capability: {
      title: capability.title,
      description: capability.description,
      icon: recordOf(capability.icon),
    },
    controls,
    surfaces,
  };
}

export function pluginCatalogRowsOf(value: unknown): PluginCatalogRow[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const parsed = catalogRowOf(row);
    return parsed === null ? [] : [parsed];
  });
}

export async function loadPluginCatalog(bridge: HostBridge): Promise<PluginCatalogRow[]> {
  return pluginCatalogRowsOf(await bridge.call('plugin.list').catch(() => []));
}

export function activeCatalogSurfaces(
  catalog: readonly PluginCatalogRow[],
  slot: PluginCatalogSlot,
): readonly PluginCatalogSurface[] {
  return catalog.flatMap((plugin) =>
    plugin.surfaces.filter(
      (surface) =>
        surface.slot === slot &&
        (surface.lifecycle === 'management' ||
          plugin.state === 'active' ||
          plugin.state === 'degraded'),
    ),
  );
}
