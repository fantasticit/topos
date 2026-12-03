import {
  parseConnectionDeclaration,
  type PluginConnectionDeclaration,
} from '@topos/plugin-contract';
import {
  PLUGIN_SETTINGS_GROUPS,
  sidebarDeclarationOf,
  type PluginSidebarSectionDeclaration,
} from '@topos/plugin-contract';
import {
  catalogFileSourcesOf,
  type PluginCatalogFileSource,
} from './plugin-catalog-file-sources.js';
import { catalogBrandIconsOf, type PluginCatalogBrandIcon } from './plugin-catalog-brand-icons.js';
import {
  catalogMentionSourcesOf,
  type PluginCatalogMentionSource,
} from './plugin-catalog-mention-sources.js';

const COMPOSER_PLACEMENTS = ['above', 'top', 'bottom', 'action'] as const;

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
/** 插件列表接收发行和本地来源；未知来源的行整条丢弃。 */
const SOURCES = ['bundled', 'local'] as const;
const SLOTS = [
  'app-feedback',
  'route',
  'settings',
  'transcript-card',
  'composer-addon',
  'conversation-overlay',
  'input-request',
  'conversation-inspector',
  'conversation-tab',
] as const;
const VISIBILITIES = ['always', 'when-active'] as const;
const LAYOUTS = ['page', 'workspace', 'panel', 'inline', 'popover'] as const;
const LIFECYCLES = ['runtime', 'management'] as const;
const EXECUTIONS = ['embedded', 'isolated'] as const;

type PluginCatalogState = (typeof STATES)[number];
type PluginCatalogSource = (typeof SOURCES)[number];
export type PluginCatalogSlot = (typeof SLOTS)[number];
type PluginCatalogLayout = (typeof LAYOUTS)[number];
type PluginCatalogLifecycle = (typeof LIFECYCLES)[number];
type PluginCatalogExecution = (typeof EXECUTIONS)[number];
export type PluginCatalogSettingsPlacement = 'plugin' | 'diagnostics' | 'pane';
/** 直接复用公开契约的分组闭集，避免接收端漂移。 */
export const PLUGIN_CATALOG_SETTINGS_GROUPS = PLUGIN_SETTINGS_GROUPS;
export type PluginCatalogSettingsGroup = (typeof PLUGIN_CATALOG_SETTINGS_GROUPS)[number];

export interface PluginCatalogSurface {
  readonly sidebarSection?: PluginSidebarSectionDeclaration | undefined;
  readonly pluginId: string;
  readonly pluginState: PluginCatalogState;
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly slot: PluginCatalogSlot;
  readonly layout: PluginCatalogLayout;
  readonly lifecycle: PluginCatalogLifecycle;
  readonly execution?: PluginCatalogExecution | undefined;
  readonly conversationVisibility?: 'all' | 'pinned' | undefined;
  readonly conversationMenu?: 'related' | 'other' | 'more' | undefined;
  readonly settingsPlacement?: PluginCatalogSettingsPlacement | undefined;
  /** 只有 `pane` 放置带：进设置弹窗哪个平台分组。 */
  readonly settingsGroup?: PluginCatalogSettingsGroup | undefined;
  readonly settingsOrder?: number | undefined;
  /** 只有 `pane` 放置带：左栏这一格与右栏表头下的一行说明。 */
  readonly description?: string | undefined;
  /** 会话检视分区的排序键与占位判据；只有 conversation-inspector 槽带。 */
  readonly order?: number | undefined;
  readonly visibleWhen?: (typeof VISIBILITIES)[number] | undefined;
  /** 所属插件清单声明的主题；界面只能订阅这里列出的，缺省即一个都不能订阅。 */
  readonly topics?: readonly string[] | undefined;
  /**
   * 所属插件声明依赖的插件 id（含可选依赖）。界面经 `conversation.create` 带召唤对象时，
   * 提供方只许是本插件、这里列出的依赖或平台自己的专家包（design §23.30）。
   */
  readonly ownerDependencies?: readonly string[] | undefined;
  /** route 槽：`primary` 即入口进侧栏一级（design §23.19 裁决 1），此时 `order` 有值。 */
  readonly navPlacement?: 'primary' | undefined;
  readonly collectionPlacement?: 'resources' | undefined;
  readonly headingOwner?: 'surface' | undefined;
  readonly settingsEntry?: string | undefined;
  /** composer-addon 槽（inline）：画在输入框上方（缺省）、框内顶部或框内底部。 */
  readonly composerPlacement?: 'above' | 'top' | 'bottom' | 'action' | undefined;
  /** composer-addon 槽：`addressed` 只在这一句交给本插件时出现。 */
  readonly composerVisibility?: 'always' | 'addressed' | 'held' | undefined;
  readonly composerTrigger?: 'status' | 'menu' | undefined;
  /** conversation-overlay 槽：`surface` 只由本插件界面经 `surface.openPanel` 打开，工作栏不出按钮。 */
  readonly launch?: 'surface' | undefined;
}

export type PluginInspectorSurface = PluginCatalogSurface & {
  readonly slot: 'conversation-inspector';
  readonly order: number;
  readonly visibleWhen: (typeof VISIBILITIES)[number];
};

/**
 * 插件是否声明了外部连接。宿主给没有连接的插件补 `{ kind: 'none' }`，所以「有这个字段」不等于
 * 「有连接」——插件卡的连接状态与侧栏的「扩展」分组都按这一处判。
 */
export function declaresConnection(row: Pick<PluginCatalogRow, 'connection'> | undefined): boolean {
  return row?.connection !== undefined && row.connection.kind !== 'none';
}

export interface PluginCatalogRow {
  readonly reason?: string | undefined;
  readonly connection?: PluginConnectionDeclaration;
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
  /** 通用文件来源（U15）：命令面板、`@` 候选、会话检视与转录回放只读这一份。 */
  readonly fileSources?: readonly PluginCatalogFileSource[] | undefined;
  /** 通用 `@` 候选来源（design §23.22）。 */
  readonly mentionSources?: readonly PluginCatalogMentionSource[] | undefined;
  /** 品牌图标（协议 1.9）：插件发出的不透明产品种子对应的内嵌图像，平台通用渲染。 */
  readonly brandIcons?: readonly PluginCatalogBrandIcon[] | undefined;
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

/**
 * settings 槽的放置。`pane` 缺省进入扩展，非法分组或空说明整条界面不认（fail-closed：
 * 不把它悄悄降成插件页里的一张卡）。
 */
function settingsPlacementOf(
  row: Record<string, unknown>,
): Pick<
  PluginCatalogSurface,
  'settingsPlacement' | 'settingsGroup' | 'description' | 'settingsOrder'
> | null {
  if (row.settingsPlacement === 'diagnostics') {
    return { settingsPlacement: 'diagnostics' };
  }
  if (row.settingsPlacement !== 'pane') {
    return {};
  }
  const settingsGroup = memberOf(
    row.settingsGroup === undefined ? 'extensions' : row.settingsGroup,
    PLUGIN_CATALOG_SETTINGS_GROUPS,
  );
  const description = typeof row.description === 'string' ? row.description.trim() : '';
  return settingsGroup === null || description === ''
    ? null
    : {
        settingsPlacement: 'pane',
        settingsGroup,
        description,
        ...(typeof row.settingsOrder === 'number' &&
        Number.isSafeInteger(row.settingsOrder) &&
        row.settingsOrder >= 0
          ? { settingsOrder: row.settingsOrder }
          : {}),
      };
}

/** 侧栏一级入口：闭集只有 `primary`，且须带非负整数 `order`；读不懂即当缺省（进插件扩展组）。 */
function routePlacementOf(
  row: Record<string, unknown>,
): Pick<PluginCatalogSurface, 'navPlacement' | 'order'> {
  const order = row.order;
  return row.navPlacement === 'primary' &&
    typeof order === 'number' &&
    Number.isSafeInteger(order) &&
    order >= 0
    ? { navPlacement: 'primary', order }
    : {};
}

function placementOf(
  slot: PluginCatalogSlot,
  row: Record<string, unknown>,
): Pick<PluginCatalogSurface, 'order' | 'visibleWhen' | 'navPlacement'> | null {
  if (slot === 'conversation-inspector') {
    return inspectorPlacementOf(row);
  }
  if (slot === 'conversation-tab') {
    const order =
      Number.isSafeInteger(row.order) && Number(row.order) >= 0 ? Number(row.order) : undefined;
    const visibleWhen = memberOf(row.visibleWhen, VISIBILITIES);
    return {
      ...(order === undefined ? {} : { order }),
      ...(visibleWhen === null ? {} : { visibleWhen }),
    };
  }
  return slot === 'route' ? routePlacementOf(row) : {};
}

/** 输入框扩展的位置与出现时机、观察面的打开方式；读不懂即当缺省。 */
function hostingOf(
  slot: PluginCatalogSlot,
  layout: PluginCatalogLayout,
  row: Record<string, unknown>,
): Pick<
  PluginCatalogSurface,
  'composerPlacement' | 'composerVisibility' | 'composerTrigger' | 'launch'
> {
  if (slot === 'conversation-overlay') {
    return row.launch === 'surface' ? { launch: 'surface' } : {};
  }
  if (slot !== 'composer-addon') {
    return {};
  }
  const placement =
    layout === 'inline' ? memberOf(row.composerPlacement, COMPOSER_PLACEMENTS) : null;
  return {
    ...(layout === 'popover' && row.composerTrigger === 'status'
      ? { composerTrigger: 'status' }
      : {}),
    ...(placement === null ? {} : { composerPlacement: placement }),
    ...(row.composerVisibility === 'addressed' || row.composerVisibility === 'held'
      ? { composerVisibility: row.composerVisibility }
      : {}),
  };
}

function surfaceOf(
  value: unknown,
  owner: {
    readonly id: string;
    readonly state: PluginCatalogState;
    readonly topics: string[];
    readonly dependencies: string[];
  },
): PluginCatalogSurface | null {
  const row = recordOf(value);
  if (row === null) {
    return null;
  }
  const slot = memberOf(row.slot, SLOTS);
  const layout = memberOf(row.layout, LAYOUTS);
  const lifecycle = memberOf(row.lifecycle, LIFECYCLES);
  const execution = row.execution === undefined ? undefined : memberOf(row.execution, EXECUTIONS);
  if (
    typeof row.id !== 'string' ||
    typeof row.title !== 'string' ||
    typeof row.icon !== 'string' ||
    slot === null ||
    layout === null ||
    lifecycle === null ||
    execution === null ||
    // 浮层布局只对输入框扩展槽成立（与契约同一条），别处出现即视为读不懂的声明。
    (layout === 'popover' && slot !== 'composer-addon')
  ) {
    return null;
  }
  if (!validSidebar(slot, lifecycle, row.sidebarSection)) {
    return null;
  }
  const placement = placementOf(slot, row);
  const settings = slot === 'settings' ? settingsPlacementOf(row) : {};
  if (placement === null || settings === null) {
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
    ...(execution === undefined ? {} : { execution }),
    conversationVisibility:
      slot === 'conversation-overlay' && row.conversationVisibility === 'pinned' ? 'pinned' : 'all',
    ...conversationMenuOf(slot, row),
    ...hostingOf(slot, layout, row),
    ...sidebarOf(slot, row),
    ...settings,
    ...placement,
    ...collectionPlacementOf(slot, row),
    ...pageHeadingOf(slot, layout, row),
    ...settingsEntryOf(slot, row),
    topics: owner.topics,
    ...(owner.dependencies.length === 0 ? {} : { ownerDependencies: owner.dependencies }),
  };
}

function settingsEntryOf(slot: PluginCatalogSlot, row: Record<string, unknown>) {
  return slot === 'route' &&
    typeof row.settingsEntry === 'string' &&
    /^[a-z][a-z0-9-]*$/.test(row.settingsEntry)
    ? { settingsEntry: row.settingsEntry }
    : {};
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
  const dependencies = stringsOf(row.dependencies);
  const owner = { id: row.id, state, topics, dependencies };
  const surfaces = (Array.isArray(row.surfaces) ? row.surfaces : []).flatMap((surface) => {
    const parsed = surfaceOf(surface, owner);
    return parsed === null ? [] : [parsed];
  });
  const controls = (Array.isArray(row.controls) ? row.controls : []).filter(
    (control): control is string => typeof control === 'string',
  );
  return {
    ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
    id: row.id,
    version: row.version,
    digest: row.digest,
    source,
    state,
    ...(row.connection === undefined
      ? {}
      : { connection: parseConnectionDeclaration(row.connection) }),
    capability: {
      title: capability.title,
      description: capability.description,
      icon: recordOf(capability.icon),
    },
    controls,
    topics,
    surfaces,
    dependencies,
    fileSources: catalogFileSourcesOf(
      row.fileSources,
      controls,
      surfaces.filter((surface) => surface.slot === 'route').map((surface) => surface.id),
    ),
    mentionSources: catalogMentionSourcesOf(row.mentionSources, controls),
    brandIcons: catalogBrandIconsOf(row.brandIcons),
  };
}

export function pluginCatalogRowsOf(value: unknown): PluginCatalogRow[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const parsed = catalogRowOf(row);
    return parsed === null ? [] : [parsed];
  });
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

/**
 * 实时卡实例的界面（`transcript-card` 槽，design §23.22）：连同停用插件的一并列出——停用插件的那一组
 * 要说「所属插件已停用」，得知道它的标题。
 */
export function catalogTranscriptCardSurfaces(
  catalog: readonly PluginCatalogRow[],
): readonly PluginCatalogSurface[] {
  return catalog.flatMap((plugin) =>
    plugin.surfaces.filter(
      (surface) => surface.slot === 'transcript-card' && surface.lifecycle === 'runtime',
    ),
  );
}

/** 设置弹窗里插件那一格的键：`plugin:<插件 id>:<界面 id>`。平台只拿它作身份，不解释里面的字。 */
export type PluginSettingsPaneKey = `plugin:${string}`;

/** 目录里声明了 `settingsPlacement: 'pane'` 的一个插件设置界面，已归好组。 */
export interface PluginSettingsPaneEntry {
  readonly key: PluginSettingsPaneKey;
  readonly group: PluginCatalogSettingsGroup;
  readonly title: string;
  readonly description: string;
  readonly surface: PluginCatalogSurface;
}

/**
 * 设置目录与搜索中的界面：活动插件的全部非诊断 settings 槽。
 * 停用的插件不在其中——那一格因此整格撤下，不留一个点进去才报错的入口。
 */
export function pluginSettingsPanesOf(
  catalog: readonly PluginCatalogRow[],
): readonly PluginSettingsPaneEntry[] {
  return activeCatalogSurfaces(catalog, 'settings').flatMap((surface) =>
    surface.settingsPlacement !== 'diagnostics'
      ? [
          {
            key: `plugin:${surface.pluginId}:${surface.id}` as const,
            group: surface.settingsGroup ?? 'extensions',
            title: surface.title,
            description: surface.description ?? '管理此插件提供的配置',
            surface,
          },
        ]
      : [],
  );
}

function collectionPlacementOf(
  slot: PluginCatalogSlot,
  row: Record<string, unknown>,
): Pick<PluginCatalogSurface, 'collectionPlacement'> {
  return slot === 'route' && row.collectionPlacement === 'resources'
    ? { collectionPlacement: 'resources' }
    : {};
}

function pageHeadingOf(
  slot: PluginCatalogSlot,
  layout: PluginCatalogLayout,
  row: Record<string, unknown>,
): Pick<PluginCatalogSurface, 'headingOwner'> {
  return slot === 'route' && layout === 'page' && row.headingOwner === 'surface'
    ? { headingOwner: 'surface' }
    : {};
}

function sidebarOf(slot: PluginCatalogSlot, row: Record<string, unknown>) {
  const declaration = sidebarDeclarationOf(row.sidebarSection);
  return slot === 'route' && row.lifecycle === 'runtime' && declaration !== null
    ? { sidebarSection: declaration }
    : {};
}

function validSidebar(slot: PluginCatalogSlot, lifecycle: PluginCatalogLifecycle, value: unknown) {
  return (
    value === undefined ||
    (slot === 'route' && lifecycle === 'runtime' && sidebarDeclarationOf(value) !== null)
  );
}

function conversationMenuOf(slot: PluginCatalogSlot, row: Record<string, unknown>) {
  const conversationMenu = memberOf(row.conversationMenu, ['related', 'other', 'more'] as const);
  return slot === 'conversation-overlay' && conversationMenu ? { conversationMenu } : {};
}
