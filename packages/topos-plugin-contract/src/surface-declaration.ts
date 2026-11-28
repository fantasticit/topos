import { sidebarDeclarationOf } from './sidebar-section.js';
/** 清单里 `declares.surfaces` 的解析：槽、布局、生命周期与各槽专属放置字段。 */
import {
  PLUGIN_SETTINGS_GROUPS,
  PluginManifestError,
  RESERVED_PRIMARY_NAV_ORDERS,
  type PluginSettingsPlacement,
  type PluginSurfaceDeclaration,
  type PluginSurfaceLayout,
  type PluginSurfaceLifecycle,
  type PluginSurfaceSlot,
} from './types.js';
import {
  arrayOf,
  fail,
  memberOf,
  objectOf,
  packagePathOf,
  rejectUnknown,
  stringOf,
} from './manifest-fields.js';

const SURFACE_KEYS = [
  'sidebarSection',
  'id',
  'title',
  'icon',
  'slot',
  'layout',
  'entry',
  'execution',
  'lifecycle',
  'conversationVisibility',
  'conversationMenu',
  'launch',
  'settingsPlacement',
  'settingsGroup',
  'settingsOrder',
  'description',
  'order',
  'visibleWhen',
  'navPlacement',
  'collectionPlacement',
  'headingOwner',
  'settingsEntry',
  'composerPlacement',
  'composerVisibility',
  'composerTrigger',
] as const;
const SURFACE_SLOTS = [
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
const SURFACE_VISIBILITIES = ['always', 'when-active'] as const;
/** 侧栏入口放置的闭集：只有「一级」这一档；缺省即进插件扩展组。 */
const SURFACE_NAV_PLACEMENTS = ['primary'] as const;
const SURFACE_LAYOUTS = ['page', 'workspace', 'panel', 'inline', 'popover'] as const;
const SURFACE_LIFECYCLES = ['runtime', 'management'] as const;
const SURFACE_EXECUTIONS = ['embedded', 'isolated'] as const;
const COMPOSER_PLACEMENTS = ['above', 'top', 'bottom', 'header'] as const;
const COMPOSER_VISIBILITIES = ['always', 'addressed', 'held'] as const;
function surfaceOf(value: unknown, index: number): PluginSurfaceDeclaration {
  const name = `toposPlugin.declares.surfaces[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, SURFACE_KEYS, name);
  const slot = memberOf(raw.slot, SURFACE_SLOTS, `${name}.slot`) as PluginSurfaceSlot;
  const layout = memberOf(raw.layout, SURFACE_LAYOUTS, `${name}.layout`) as PluginSurfaceLayout;
  const lifecycle = memberOf(
    raw.lifecycle,
    SURFACE_LIFECYCLES,
    `${name}.lifecycle`,
  ) as PluginSurfaceLifecycle;
  if (lifecycle === 'management' && slot !== 'settings') {
    return fail(`${name} 的 management 生命周期只允许用于 settings 槽。`);
  }
  const overlay = overlayFieldsOf(raw, slot, name);
  const settingsPlacement =
    raw.settingsPlacement === undefined
      ? undefined
      : memberOf(
          raw.settingsPlacement,
          ['plugin', 'diagnostics', 'pane'] as const,
          `${name}.settingsPlacement`,
        );
  if (settingsPlacement !== undefined && slot !== 'settings') {
    return fail(`${name}.settingsPlacement 只允许用于 settings 槽。`);
  }
  const pane = settingsPaneOf(raw, settingsPlacement, lifecycle, name);
  if ((slot === 'input-request' || slot === 'conversation-inspector') && layout !== 'inline') {
    return fail(`${name} 的 ${slot} 槽只允许使用 inline 布局。`);
  }
  if (slot === 'conversation-tab' && layout !== 'page') {
    return fail(`${name} 的 conversation-tab 槽只允许使用 page 布局。`);
  }
  if (layout === 'popover' && slot !== 'composer-addon') {
    return fail(`${name} 的 popover 布局只允许用于 composer-addon 槽。`);
  }
  const placement =
    slot === 'route' && raw.navPlacement !== undefined
      ? routePlacementOf(raw, name)
      : inspectorPlacementOf(raw, slot, name);
  const composer = composerPlacementOf(raw, slot, layout, name);
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    title: stringOf(raw.title, `${name}.title`),
    icon: stringOf(raw.icon, `${name}.icon`),
    slot,
    layout,
    entry: packagePathOf(raw.entry, `${name}.entry`),
    ...(raw.execution === undefined
      ? {}
      : { execution: memberOf(raw.execution, SURFACE_EXECUTIONS, `${name}.execution`) }),
    lifecycle,
    ...overlay,
    ...sidebarOf(raw, slot, lifecycle, name),
    ...(settingsPlacement === undefined ? {} : { settingsPlacement }),
    ...pane,
    ...placement,
    ...collectionPlacementOf(raw, slot, name),
    ...headingOwnerOf(raw, slot, layout, name),
    ...settingsEntryOf(raw, slot, name),
    ...composer,
  });
}

function settingsEntryOf(raw: Record<string, unknown>, slot: PluginSurfaceSlot, name: string) {
  if (raw.settingsEntry === undefined) {
    return {};
  }
  if (
    slot !== 'route' ||
    typeof raw.settingsEntry !== 'string' ||
    !/^[a-z][a-z0-9-]*$/.test(raw.settingsEntry)
  ) {
    return fail(`${name}.settingsEntry 只允许 route 声明有效的设置页标识。`);
  }
  return { settingsEntry: raw.settingsEntry };
}

/**
 * 输入框扩展的位置与出现时机（design §23.15 v2 修订·偏差 2）：只认 composer-addon 槽；位置只对
 * inline 布局有意义（popover 本来就画在工具条上）。
 */
function composerPlacementOf(
  raw: Record<string, unknown>,
  slot: PluginSurfaceSlot,
  layout: PluginSurfaceLayout,
  name: string,
): Pick<PluginSurfaceDeclaration, 'composerPlacement' | 'composerVisibility' | 'composerTrigger'> {
  if (slot !== 'composer-addon') {
    for (const key of ['composerPlacement', 'composerVisibility', 'composerTrigger'] as const) {
      if (raw[key] !== undefined) {
        fail(`${name}.${key} 只允许用于 composer-addon 槽。`);
      }
    }
    return {};
  }
  if (raw.composerPlacement !== undefined && layout !== 'inline') {
    return fail(`${name}.composerPlacement 只允许用于 inline 布局。`);
  }
  if (raw.composerTrigger !== undefined && layout !== 'popover') {
    return fail(`${name}.composerTrigger 只允许用于 popover 布局。`);
  }
  const composerTrigger =
    raw.composerTrigger === undefined
      ? undefined
      : memberOf(raw.composerTrigger, ['status', 'menu'] as const, `${name}.composerTrigger`);
  const composerPlacement =
    raw.composerPlacement === undefined
      ? undefined
      : memberOf(raw.composerPlacement, COMPOSER_PLACEMENTS, `${name}.composerPlacement`);
  const composerVisibility =
    raw.composerVisibility === undefined
      ? undefined
      : memberOf(raw.composerVisibility, COMPOSER_VISIBILITIES, `${name}.composerVisibility`);
  return {
    ...(composerTrigger === undefined ? {} : { composerTrigger }),
    ...(composerPlacement === undefined ? {} : { composerPlacement }),
    ...(composerVisibility === undefined ? {} : { composerVisibility }),
  };
}

/** 会话观察面的两格（只认 conversation-overlay 槽）：只在固定展示会话出现、以及怎么打开。 */
function overlayFieldsOf(
  raw: Record<string, unknown>,
  slot: PluginSurfaceSlot,
  name: string,
): Pick<PluginSurfaceDeclaration, 'conversationVisibility' | 'conversationMenu' | 'launch'> {
  const conversationMenu =
    raw.conversationMenu === undefined
      ? undefined
      : memberOf(
          raw.conversationMenu,
          ['related', 'other', 'more'] as const,
          `${name}.conversationMenu`,
        );
  if (conversationMenu !== undefined && slot !== 'conversation-overlay') {
    return fail(`${name}.conversationMenu 只允许用于 conversation-overlay 槽。`);
  }
  const conversationVisibility =
    raw.conversationVisibility === undefined
      ? undefined
      : memberOf(
          raw.conversationVisibility,
          ['all', 'pinned'] as const,
          `${name}.conversationVisibility`,
        );
  if (conversationVisibility !== undefined && slot !== 'conversation-overlay') {
    return fail(`${name}.conversationVisibility 只允许用于 conversation-overlay 槽。`);
  }
  const launch =
    raw.launch === undefined
      ? undefined
      : memberOf(raw.launch, ['surface'] as const, `${name}.launch`);
  if (launch !== undefined && slot !== 'conversation-overlay') {
    return fail(`${name}.launch 只允许用于 conversation-overlay 槽。`);
  }
  return {
    ...(conversationMenu === undefined ? {} : { conversationMenu }),
    ...(conversationVisibility === undefined ? {} : { conversationVisibility }),
    ...(launch === undefined ? {} : { launch }),
  };
}

/**
 * 设置弹窗一格（U16）：`pane` 放置使用平台闭集分组（缺省 extensions）与非空说明，其它放置一律拒绝这两格。
 * 只允许 runtime 生命周期——停用后整格撤下，不留一个点进去才报错的入口。
 */
function settingsPaneOf(
  raw: Record<string, unknown>,
  placement: PluginSettingsPlacement | undefined,
  lifecycle: PluginSurfaceLifecycle,
  name: string,
): Pick<PluginSurfaceDeclaration, 'settingsGroup' | 'description' | 'settingsOrder'> {
  if (placement !== 'pane') {
    for (const key of ['settingsGroup', 'description', 'settingsOrder'] as const) {
      if (raw[key] !== undefined) {
        fail(`${name}.${key} 只允许用于 settingsPlacement 为 pane 的设置界面。`);
      }
    }
    return {};
  }
  if (lifecycle !== 'runtime') {
    return fail(`${name} 的 pane 放置只允许 runtime 生命周期。`);
  }
  const settingsGroup = memberOf(
    raw.settingsGroup === undefined ? 'extensions' : raw.settingsGroup,
    PLUGIN_SETTINGS_GROUPS,
    `${name}.settingsGroup`,
  );
  const description = stringOf(raw.description, `${name}.description`);
  if (description.trim() === '') {
    return fail(`${name}.description 不能为空。`);
  }
  const settingsOrder = raw.settingsOrder;
  if (
    settingsOrder !== undefined &&
    (typeof settingsOrder !== 'number' || !Number.isSafeInteger(settingsOrder) || settingsOrder < 0)
  ) {
    return fail(`${name}.settingsOrder 必须是非负整数。`);
  }
  return { settingsGroup, description, ...(settingsOrder === undefined ? {} : { settingsOrder }) };
}

/**
 * 侧栏一级入口（design §23.19 裁决 1）：route 槽声明 `navPlacement: 'primary'` 时 `order` 必填，
 * 一级插件入口按 `order` 升序、同序按 (插件 id, surface id) 排在「新建任务」与「插件」之间。
 */
function routePlacementOf(
  raw: Record<string, unknown>,
  name: string,
): Pick<PluginSurfaceDeclaration, 'order' | 'navPlacement'> {
  if (raw.visibleWhen !== undefined) {
    return fail(`${name}.visibleWhen 只允许用于 conversation-inspector 槽。`);
  }
  const navPlacement = memberOf(raw.navPlacement, SURFACE_NAV_PLACEMENTS, `${name}.navPlacement`);
  const order = raw.order;
  if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 0) {
    return fail(`${name}.order 必须是非负整数（声明 navPlacement 时必填）。`);
  }
  if (RESERVED_PRIMARY_NAV_ORDERS.includes(order)) {
    throw new PluginManifestError(
      `${name}.order=${order} 是平台一级入口保留的位置，请换一个数值。`,
      {
        reason: 'PRIMARY_NAV_ORDER_RESERVED',
      },
    );
  }
  return { navPlacement, order };
}

/** 会话检视分区的排序键与占位判据：该槽必填，其它槽一律拒绝。 */
function inspectorPlacementOf(
  raw: Record<string, unknown>,
  slot: PluginSurfaceSlot,
  name: string,
): Pick<PluginSurfaceDeclaration, 'order' | 'visibleWhen'> {
  if (slot === 'conversation-tab') {
    if (raw.navPlacement !== undefined) {
      return fail(`${name}.navPlacement 只允许用于 route 槽。`);
    }
    const order = raw.order;
    if (
      order !== undefined &&
      (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 0)
    ) {
      return fail(`${name}.order 必须是非负整数。`);
    }
    return {
      ...(order === undefined ? {} : { order }),
      ...(raw.visibleWhen === undefined
        ? {}
        : { visibleWhen: memberOf(raw.visibleWhen, SURFACE_VISIBILITIES, `${name}.visibleWhen`) }),
    };
  }
  if (slot !== 'conversation-inspector') {
    for (const key of ['order', 'visibleWhen', 'navPlacement'] as const) {
      if (raw[key] !== undefined) {
        fail(`${name}.${key} 只允许用于 conversation-inspector 槽。`);
      }
    }
    return {};
  }
  const order = raw.order;
  if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 0) {
    return fail(`${name}.order 必须是非负整数。`);
  }
  const visibleWhen = memberOf(raw.visibleWhen, SURFACE_VISIBILITIES, `${name}.visibleWhen`);
  return { order, visibleWhen };
}

export function surfacesOf(value: unknown): readonly PluginSurfaceDeclaration[] {
  const surfaces = arrayOf(value, 'toposPlugin.declares.surfaces').map(surfaceOf);
  rejectDuplicatePluginSettings(surfaces);
  return Object.freeze(surfaces);
}

/**
 * 同一插件至多一个「从插件页进入」的 settings 界面（缺省放置等同 `plugin`）：平台把它投影成卡片上
 * 唯一的「配置」入口，第二个只会被静默忽略，所以在契约层整份拒收。
 */
function rejectDuplicatePluginSettings(surfaces: readonly PluginSurfaceDeclaration[]): void {
  const owned = surfaces.filter(
    (one) =>
      one.slot === 'settings' &&
      (one.settingsPlacement === undefined || one.settingsPlacement === 'plugin'),
  );
  if (owned.length > 1) {
    fail(
      `toposPlugin.declares.surfaces 至多声明一个 settingsPlacement 为 plugin（含缺省）的 settings 界面，` +
        `实际有 ${owned.length} 个：${owned.map((one) => one.id).join('、')}。`,
    );
  }
}

/** 集合成员只描述导航归属，不改变执行作用域或侧栏位置。 */
function collectionPlacementOf(
  raw: Record<string, unknown>,
  slot: PluginSurfaceSlot,
  name: string,
): Pick<PluginSurfaceDeclaration, 'collectionPlacement'> {
  if (raw.collectionPlacement === undefined) {
    return {};
  }
  if (slot !== 'route') {
    return fail(`${name}.collectionPlacement 只允许用于 route 槽。`);
  }
  return {
    collectionPlacement: memberOf(
      raw.collectionPlacement,
      ['resources'] as const,
      `${name}.collectionPlacement`,
    ),
  };
}

function headingOwnerOf(
  raw: Record<string, unknown>,
  slot: PluginSurfaceSlot,
  layout: PluginSurfaceLayout,
  name: string,
): Pick<PluginSurfaceDeclaration, 'headingOwner'> {
  if (raw.headingOwner === undefined) {
    return {};
  }
  if (slot !== 'route' || layout !== 'page') {
    return fail(`${name}.headingOwner 只允许用于整页路由。`);
  }
  return { headingOwner: memberOf(raw.headingOwner, ['surface'] as const, `${name}.headingOwner`) };
}

function sidebarOf(
  raw: Record<string, unknown>,
  slot: PluginSurfaceSlot,
  lifecycle: PluginSurfaceLifecycle,
  name: string,
) {
  if (raw.sidebarSection === undefined) {
    return {};
  }
  const declaration = sidebarDeclarationOf(raw.sidebarSection);
  if (slot !== 'route' || lifecycle !== 'runtime' || declaration === null) {
    return fail(`${name}.sidebarSection 必须是运行期路由的有效分区声明。`);
  }
  return { sidebarSection: declaration };
}
