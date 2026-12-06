import type { ReactNode } from 'react';
import type {
  SettingsPageRegistration,
  SettingsPane,
  SettingsGroupId,
  SettingsSearchItem,
} from '@/shared/lib/settings-page.js';
export type { SettingsPane, SettingsGroupId } from '@/shared/lib/settings-page.js';
import {
  type PluginCatalogSurface,
  type PluginSettingsPaneEntry,
  type PluginSettingsPaneKey,
} from '@/features/capabilities/data/index.js';

export { pluginSettingsPanesOf } from '@/features/capabilities/data/index.js';
export type { PluginSettingsPaneEntry, PluginSettingsPaneKey };

/**
 * 设置壳左侧那份导航的**唯一真相来源**：有哪几格、每一格叫什么、它归在哪一组、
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
  'shortcuts' | 'model' | 'user' | 'profile' | 'archived' | 'diagnostics' | 'security';

/** 插件设置分组使用公开契约闭集；支持、连接与归档分组可由平台页面单独使用。 */

export interface SettingsNavItem {
  readonly key: SettingsPane;
  readonly title: string;
  readonly description: string;
  readonly icon?: ReactNode;
  readonly order?: number | undefined;
  readonly keywords?: readonly string[];
  /** 本页可被搜索直达的设置项。 */
  readonly items?: readonly SettingsSearchItem[];
  readonly parent?: SettingsPane;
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
  shortcuts: '键盘快捷键',
  model: '模型',
  user: '通用',
  profile: '使用概览',
  archived: '已归档任务',
  diagnostics: '诊断',
  security: '安全中心',
};

export const PANE_DESCRIPTIONS: Readonly<Record<PlatformSettingsPane, string>> = {
  shortcuts: '全局操作与输入方式',
  model: '模型能力、提供商与默认模型',
  user: '后台运行、通知与称呼',
  profile: '本机任务与用量统计',
  archived: '恢复已归档的任务，或彻底删除它的对话记录',
  diagnostics: '环境、运行与故障检查',
  security: '审批规则、运行防护与审计日志',
};

/** 平台页面保留原组；贡献按公开声明归组，不解释具体能力身份。 */
export const SETTINGS_NAV: readonly SettingsNavGroup[] = [
  { id: 'preferences', title: '偏好设置', panes: ['user'] },
  { id: 'model', title: '模型', panes: ['model'] },
  { id: 'data-security', title: '任务与系统', panes: ['shortcuts', 'security', 'archived'] },
  { id: 'support', title: '支持', panes: ['diagnostics'] },
  { id: 'connections', title: '连接', panes: [] },
  { id: 'work-mode', title: '', panes: [] },
  { id: 'extensions', title: '', panes: [] },
  { id: 'about', title: '', panes: [] },
];
const PANE_ORDER: Readonly<Record<PlatformSettingsPane, number>> = {
  user: 10,
  model: 10,
  shortcuts: 10,
  security: 30,
  archived: 50,
  profile: 5,
  diagnostics: 50,
};

/**
 * 把「这一刻摆得出来的那几格」摊成左侧的分组。
 *
 * **顺序只由 `SETTINGS_NAV` 说了算**：调用方给的是一个集合，它自己的先后不作数——
 * 两处各定一次顺序，迟早对不上。平台项在前，插件项按声明顺序与稳定键排在后；缺省顺序排末尾。**整组一格都
 * 不剩时连组标题一起收起来**，否则用户会看到一个下面什么都没有的标题。
 */
export function settingsNavOf(
  available: readonly PlatformSettingsPane[],
  plugins: readonly PluginSettingsPaneEntry[] = [],
  pages: readonly SettingsPageRegistration[] = [],
): readonly SettingsNavSection[] {
  return SETTINGS_NAV.map((group) => ({
    id: group.id,
    title: group.title,
    items: [
      ...[
        ...group.panes
          .filter((pane) => available.includes(pane) && !pages.some((page) => page.id === pane))
          .map((pane) => ({
            key: pane,
            title: PANE_TITLES[pane],
            description: PANE_DESCRIPTIONS[pane],
            order: PANE_ORDER[pane],
            ...(pane === 'archived' ? { parent: 'task-management' } : {}),
          })),
        ...pages
          .filter((page) => page.group === group.id)
          .map((page) => ({
            key: page.id,
            title: page.title,
            description: page.description,
            order: page.order ?? PANE_ORDER[page.id as PlatformSettingsPane],
            ...(page.parent === undefined ? {} : { parent: page.parent }),
            ...(page.icon === undefined ? {} : { icon: page.icon }),
            ...(page.keywords === undefined ? {} : { keywords: page.keywords }),
            ...(page.items === undefined ? {} : { items: page.items }),
          })),
      ].sort(settingsItemOrder),
      ...plugins
        .filter((entry) => entry.group === group.id)
        .map((entry) => ({
          key: entry.key,
          title: entry.title,
          description: entry.description,
          surface: entry.surface,
          order: entry.surface.settingsOrder,
          ...(entry.group === 'preferences'
            ? {}
            : { parent: entry.group === 'model' ? 'model' : 'plugins' }),
        }))
        .sort(settingsItemOrder),
    ],
  })).filter((group) => group.items.length > 0);
}

/** 未声明顺序始终位于显式顺序之后；同序不受显示标题和输入顺序影响。 */
function settingsItemOrder(a: SettingsNavItem, b: SettingsNavItem): number {
  return (a.order ?? Infinity) - (b.order ?? Infinity) || a.key.localeCompare(b.key);
}

export interface SettledSettingsPane {
  readonly pane: SettingsPane;
  /** 刚刚消失的那一格（插件停用等）；只在它是插件格时给，供一次性提示用。 */
  readonly removed?: SettingsNavItem | undefined;
}

/**
 * 当前那一格从导航里消失之后落到哪儿（design §23.13 A-03）。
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

/** 一级清单展平；贡献与平台项共用公开 order，不按贡献身份特判。 */
export function flatSettingsItems(sections: readonly SettingsNavSection[]): SettingsNavItem[] {
  const items = sections.flatMap((section) => [...section.items].sort(settingsItemOrder));
  const usage = items.filter((item) => item.key === 'usage');
  const result = items.filter((item) => item.key !== 'usage');
  const model = result.findIndex((item) => item.key === 'model');
  result.splice(model < 0 ? 0 : model + 1, 0, ...usage);
  return result;
}
