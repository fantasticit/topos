/** 目录只需要一条只读调用；不引宿主桥类型，好让验收用例跨包复用这份解析。 */
interface CatalogSource {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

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
  'conversation-inspector',
] as const;
const VISIBILITIES = ['always', 'when-active'] as const;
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
  /** 会话检视分区的排序键与占位判据；只有 conversation-inspector 槽带。 */
  readonly order?: number | undefined;
  readonly visibleWhen?: (typeof VISIBILITIES)[number] | undefined;
  /** 所属插件清单声明的主题；界面只能订阅这里列出的，缺省即一个都不能订阅。 */
  readonly topics?: readonly string[] | undefined;
}

export type PluginInspectorSurface = PluginCatalogSurface & {
  readonly slot: 'conversation-inspector';
  readonly order: number;
  readonly visibleWhen: (typeof VISIBILITIES)[number];
};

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
  readonly topics?: readonly string[] | undefined;
  readonly surfaces: readonly PluginCatalogSurface[];
  /** 声明依赖的插件 id。缺席即没有（老宿主不发这一格）。 */
  readonly dependencies?: readonly string[] | undefined;
}

function memberOf<const T extends readonly string[]>(value: unknown, values: T): T[number] | null {
  return typeof value === 'string' && values.includes(value) ? (value as T[number]) : null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function inspectorPlacementOf(
  row: Record<string, unknown>,
): Pick<PluginInspectorSurface, 'order' | 'visibleWhen'> | null {
  const visibleWhen = memberOf(row.visibleWhen, VISIBILITIES);
  const order = row.order;
  return typeof order === 'number' && Number.isSafeInteger(order) && order >= 0 && visibleWhen
    ? { order, visibleWhen }
    : null;
}

function surfaceOf(
  value: unknown,
  owner: { readonly id: string; readonly state: PluginCatalogState; readonly topics: string[] },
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
  const placement = slot === 'conversation-inspector' ? inspectorPlacementOf(row) : {};
  if (placement === null) {
    return null;
  }
  return {
    pluginId: owner.id,
    pluginState: owner.state,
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
    ...placement,
    topics: owner.topics,
  };
}

function stringsOf(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  );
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
  const topics = stringsOf(row.topics);
  const owner = { id: row.id, state, topics };
  const surfaces = (Array.isArray(row.surfaces) ? row.surfaces : []).flatMap((surface) => {
    const parsed = surfaceOf(surface, owner);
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
    topics,
    surfaces,
    dependencies: stringsOf(row.dependencies),
  };
}

export function pluginCatalogRowsOf(value: unknown): PluginCatalogRow[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const parsed = catalogRowOf(row);
    return parsed === null ? [] : [parsed];
  });
}

export async function loadPluginCatalog(bridge: CatalogSource): Promise<PluginCatalogRow[]> {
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

/** 会话检视分区：连同停用插件的一并列出，是否挂载由检视列按插件状态决定。 */
export function catalogInspectorSurfaces(
  catalog: readonly PluginCatalogRow[],
): readonly PluginInspectorSurface[] {
  return catalog.flatMap((plugin) =>
    plugin.surfaces.filter(
      (surface): surface is PluginInspectorSurface => surface.slot === 'conversation-inspector',
    ),
  );
}
