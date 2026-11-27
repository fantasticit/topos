import { EmptyState } from '@topos/ui/shared/ui/EmptyState.js';
import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { SettingsGroupId, SettingsPane } from './settings-nav.js';

export interface SettingsPageContext {
  readonly tab: SettingsPane;
  readonly section: string | undefined;
  readonly visible: boolean;
  navigate(tab: SettingsPane, section?: string): void;
  setDirty(dirty: boolean): void;
}
/** 页面模块导出声明，由组合层汇集，不在导入时修改全局注册表。 */
export interface SettingsPageRegistration {
  readonly id: SettingsPane;
  readonly title: string;
  readonly description: string;
  readonly icon?: ReactNode;
  readonly group: SettingsGroupId;
  readonly keywords?: readonly string[];
  readonly component: ComponentType<SettingsPageContext>;
}
const Pages = createContext<readonly SettingsPageRegistration[]>([]);
export function SettingsPagesProvider(props: {
  readonly pages: readonly SettingsPageRegistration[];
  readonly children: ReactNode;
}) {
  return <Pages.Provider value={props.pages}>{props.children}</Pages.Provider>;
}
export function useSettingsPages(): readonly SettingsPageRegistration[] {
  return useContext(Pages);
}
export function defineSettingsPages(
  ...modules: readonly (readonly SettingsPageRegistration[])[]
): readonly SettingsPageRegistration[] {
  const pages = modules.flat();
  const ids = new Set<string>();
  for (const page of pages) {
    if (!/^[a-z][a-z0-9-]*$/.test(page.id)) {
      throw new Error('设置页面标识无效');
    }
    if (ids.has(page.id)) {
      throw new Error(`设置页面重复注册：${page.id}`);
    }
    ids.add(page.id);
  }
  return pages;
}
/** 汇聚前的统一空态，能力页接入时替换声明。 */
export function SettingsUnavailable() {
  return <EmptyState title="尚未提供" />;
}
export const PENDING_SETTINGS_PAGES: readonly SettingsPageRegistration[] = [
  ['usage', '用量', 'data-security'],
  ['usage-history', '用量历史', 'data-security'],
  ['channels', '消息渠道', 'work-mode'],
  ['task-island', '任务状态浮窗', 'preferences'],
  ['task-import', '任务导入', 'data-security'],
  ['remote', '远程连接', 'work-mode'],
  ['shared', '共享任务', 'work-mode'],
  ['auto-actions', '自动操作', 'preferences'],
  ['storage', '存储', 'data-security'],
  ['about', '关于', 'data-security'],
].map(([id, title, group]) => ({
  id: id as SettingsPane,
  title: title as string,
  description: '',
  group: group as SettingsGroupId,
  component: SettingsUnavailable,
}));

export function mergeSettingsPages(
  pages: readonly SettingsPageRegistration[],
): readonly SettingsPageRegistration[] {
  return [
    ...PENDING_SETTINGS_PAGES.filter((pending) => !pages.some((page) => page.id === pending.id)),
    ...defineSettingsPages(pages),
  ];
}
