import type { ComponentType, ReactNode } from 'react';
import type { PluginSettingsGroup } from '@topos/plugin-contract';
export type SettingsPane = string & {};
export type SettingsGroupId =
  PluginSettingsGroup | 'archived' | 'support' | 'connections' | 'about' | 'extensions';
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
  readonly order?: number;
  /** 二级页仍可搜索及直达；缺省显示为一级导航。 */
  readonly parent?: SettingsPane;
  readonly keywords?: readonly string[];
  /** 条目级搜索项：命中后跳到本页，并聚焦带同名 `searchId` 的设置行里的控件。 */
  readonly items?: readonly SettingsSearchItem[];
  readonly component: ComponentType<SettingsPageContext>;
}

/** 一个可被搜索直达的设置项。`title` 用界面上的真实名字。 */
export interface SettingsSearchItem {
  /** 与设置行的 `searchId` 一致，只需在本页内唯一。 */
  readonly id: string;
  readonly title: string;
  readonly keywords?: readonly string[];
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
