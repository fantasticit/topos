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
