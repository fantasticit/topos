/*
 * 直引目录模型那一个无依赖文件、走相对路径：验收包经 `@topos/app/settings-nav` 拿这份推导去
 * 对真实 Host 目录（Wire），而那边的 `@/` 指的是 Host 的源码树。
 */
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
  type PluginCatalogSettingsGroup as PluginSettingsGroup,
  type PluginCatalogSurface,
} from '../../features/capabilities/data/plugin-catalog.js';

/**
 * 设置弹窗左侧那份导航的**唯一真相来源**：有哪几格、每一格叫什么、它归在哪一组、
 * 组与组之间谁在前。
 *
 * 从前这三件事分散在两处：一个 `availablePanes` 数组定顺序，一句写死的
 * `item === 'security'` 在渲染时插一行组标题。于是左侧只有第二组有标题，上面那七项
 * 挤成一条长清单——其中「已归档任务」根本不是一项设置，它是**内容**，却和「外观」
 * 「快捷键」并排。分组表把顺序与归属合成一件事：**加一格必须先回答它属于哪一组**，
 * 答不上来的那一格会被 `settings-nav` 的用例当场挡下（漏进任何一组即从导航消失）。
 */

/** 平台自己的那几格。插件的格不在这里——它们由目录里 `settingsPlacement: 'pane'` 的界面生成。 */
export type PlatformSettingsPane =
  | 'agent-conversation'
  | 'shortcuts'
  | 'model'
  | 'user'
  | 'profile'
  | 'archived'
  | 'diagnostics'
  | 'security';

/** 插件那一格的键：`plugin:<插件 id>:<界面 id>`。平台只拿它作身份，不解释里面的字。 */
export type PluginSettingsPaneKey = `plugin:${string}`;

export type SettingsPane = PlatformSettingsPane | PluginSettingsPaneKey;

/**
 * 分组键。前四组同时是插件可选的平台闭集（`@topos/plugin-contract` 的 `PLUGIN_SETTINGS_GROUPS`，
 * 用例钉住与契约一致）；「已归档」只放平台自己的内容，插件进不来。
 */
export type SettingsGroupId = PluginSettingsGroup | 'archived';

/** 目录里声明了 `settingsPlacement: 'pane'` 的一个插件设置界面，已归好组。 */
export interface PluginSettingsPaneEntry {
  readonly key: PluginSettingsPaneKey;
  readonly group: PluginSettingsGroup;
  readonly title: string;
  readonly description: string;
  readonly surface: PluginCatalogSurface;
}

export interface SettingsNavItem {
  readonly key: SettingsPane;
  readonly title: string;
  readonly description: string;
  /** 只有插件那一格带：右栏要用它挂隔离界面。 */
  readonly surface?: PluginCatalogSurface | undefined;
}

export interface SettingsNavGroup {
  readonly id: SettingsGroupId;
  readonly title: string;
  readonly panes: readonly PlatformSettingsPane[];
}

export interface SettingsNavSection {
  readonly id: SettingsGroupId;
  readonly title: string;
  readonly items: readonly SettingsNavItem[];
}

/** 每一格的标题。**一处定义**：导航按钮与右侧表头各写一遍必然漂移。 */
export const PANE_TITLES: Readonly<Record<PlatformSettingsPane, string>> = {
  'agent-conversation': 'Agent 对话',
  shortcuts: '快捷键',
  model: '模型',
  user: '通用',
  profile: '使用概览',
  archived: '已归档任务',
  diagnostics: '诊断',
  security: '安全中心',
};

export const PANE_DESCRIPTIONS: Readonly<Record<PlatformSettingsPane, string>> = {
  'agent-conversation': '上下文发送、自动摘要与会话续接',
  shortcuts: '全局操作与输入方式',
  model: '模型档案与默认模型',
  user: '后台运行、通知与称呼',
  profile: '本机任务与用量统计',
  archived: '恢复已归档的任务，或彻底删除它的对话记录',
  diagnostics: '环境、运行与故障检查',
  security: '审批规则、运行防护与审计日志',
};

/**
 * 五组，按它们在左侧从上到下的先后。
 *
 * 分组的判据是**用户来这里要办的是哪一类事**，不是实现上谁挨着谁：
 *
 * - **工作方式**：管理长期存在的助理及其对话与通道。
 * - **偏好设置**：改完立刻改变自己这台机器上的使用方式。
 * - **模型与能力**：决定助理凭什么这样工作——用哪个模型、启用的能力各自怎么配。组名不写
 *   任何一块能力的名字：插件经平台闭集分组进到这一组，平台不替它们起名（design §23.11）。
 * - **数据与安全**：本机数据与运行的记录——用量、审批与审计、故障自检。
 * - **已归档**：从视野里收起来、但没有删掉的东西，来这里找回。
 *   目前只有任务一类；将来的已归档会话、已归档文件进同一组，不再各自另立一组。
 *
 * **「已归档」排在最后**：五组里只有它是"平时不去、要找东西才去"的一组，其余四组都是
 * 配置与记录。把它夹在中间，会把「模型与能力」和「数据与安全」这两组配置项劈开。
 */
export const SETTINGS_NAV: readonly SettingsNavGroup[] = [
  { id: 'work-mode', title: '工作方式', panes: ['agent-conversation'] },
  { id: 'preferences', title: '偏好设置', panes: ['user', 'shortcuts'] },
  { id: 'model', title: '模型与能力', panes: ['model'] },
  { id: 'data-security', title: '数据与安全', panes: ['profile', 'security', 'diagnostics'] },
  { id: 'archived', title: '已归档', panes: ['archived'] },
];

/**
 * 目录里能进设置弹窗的插件界面：活动插件的 settings 槽、`settingsPlacement: 'pane'`。
 * 停用的插件不在其中——那一格因此整格撤下，不留一个点进去才报错的入口。
 */
export function pluginSettingsPanesOf(
  catalog: readonly PluginCatalogRow[],
): readonly PluginSettingsPaneEntry[] {
  return activeCatalogSurfaces(catalog, 'settings').flatMap((surface) =>
    surface.settingsPlacement === 'pane' &&
    surface.settingsGroup !== undefined &&
    surface.description !== undefined
      ? [
          {
            key: `plugin:${surface.pluginId}:${surface.id}` as const,
            group: surface.settingsGroup,
            title: surface.title,
            description: surface.description,
            surface,
          },
        ]
      : [],
  );
}

/**
 * 把「这一刻摆得出来的那几格」摊成左侧的分组。
 *
 * **顺序只由 `SETTINGS_NAV` 说了算**：调用方给的是一个集合，它自己的先后不作数——
 * 两处各定一次顺序，迟早对不上。插件的格排在本组平台格之后、按目录顺序。**整组一格都
 * 不剩时连组标题一起收起来**，否则用户会看到一个下面什么都没有的标题。
 */
export function settingsNavOf(
  available: readonly PlatformSettingsPane[],
  plugins: readonly PluginSettingsPaneEntry[] = [],
): readonly SettingsNavSection[] {
  return SETTINGS_NAV.map((group) => ({
    id: group.id,
    title: group.title,
    items: [
      ...group.panes
        .filter((pane) => available.includes(pane))
        .map((pane) => ({
          key: pane,
          title: PANE_TITLES[pane],
          description: PANE_DESCRIPTIONS[pane],
        })),
      ...plugins
        .filter((entry) => entry.group === group.id)
        .map((entry) => ({
          key: entry.key,
          title: entry.title,
          description: entry.description,
          surface: entry.surface,
        })),
    ],
  })).filter((group) => group.items.length > 0);
}

export interface SettledSettingsPane {
  readonly pane: SettingsPane;
  /** 刚刚消失的那一格（插件停用等）；只在它是插件格时给，供一次性提示用。 */
  readonly removed?: SettingsNavItem | undefined;
}

/**
 * 当前那一格从导航里消失之后落到哪儿（design §23.11 A-03）。
 *
 * 仍在就原地不动；不在了就落到**它原来那一组**此刻的第一格，那一组整组没了才落到整张
 * 导航的第一格。判据只有这一处：右栏渲染与提示都读它的结果，不各判一次。
 */
export function settledSettingsPane(
  current: SettingsPane,
  previous: readonly SettingsNavSection[],
  next: readonly SettingsNavSection[],
): SettledSettingsPane {
  const all = next.flatMap((group) => group.items);
  if (all.some((item) => item.key === current)) {
    return { pane: current };
  }
  const before = previous.find((group) => group.items.some((item) => item.key === current));
  const removed = before?.items.find((item) => item.key === current);
  const fallback = next.find((group) => group.id === before?.id)?.items[0] ?? all[0] ?? undefined;
  return {
    pane: fallback?.key ?? current,
    ...(removed?.surface === undefined ? {} : { removed }),
  };
}
