import { MagnifyingGlass, SidebarSimple } from '@phosphor-icons/react';
import { Button } from 'antd';

import type { AppShortcuts } from '@/features/preferences/model/index.js';
import { shortcutAriaKeys, shortcutLabel } from '@/features/preferences/index.js';
import styles from '@/shared/ui/layout.module.css';

/** 整个窗口都要够得着的入口，不属于任何一栏的内容。 */
export function ShellTitlebarTools(props: {
  readonly collapsed: boolean;
  readonly shortcuts: AppShortcuts;
  readonly onToggleSidebar: () => void;
  readonly onSearch: () => void;
}) {
  const sidebarShortcut = shortcutLabel(props.shortcuts.toggleSidebar);
  const paletteShortcut = shortcutLabel(props.shortcuts.openCommandPalette);
  const sidebarLabel = props.collapsed ? '展开侧边栏' : '收起侧边栏';

  return (
    <div className={styles.shellTitlebarTools} data-shell-titlebar-tools="true">
      <Button
        type="text"
        htmlType="button"
        data-collapse-sidebar="true"
        aria-label={sidebarLabel}
        aria-keyshortcuts={shortcutAriaKeys(props.shortcuts.toggleSidebar)}
        title={`${sidebarLabel}${sidebarShortcut === '' ? '' : `（${sidebarShortcut}）`}`}
        icon={<SidebarSimple size={17} />}
        onClick={props.onToggleSidebar}
      />
      <Button
        type="text"
        htmlType="button"
        data-session-search-toggle="true"
        aria-label="搜索任务、文件与命令"
        aria-keyshortcuts={shortcutAriaKeys(props.shortcuts.openCommandPalette)}
        title={`搜索任务、文件与命令${paletteShortcut === '' ? '' : `（${paletteShortcut}）`}`}
        icon={<MagnifyingGlass size={17} />}
        onClick={props.onSearch}
      />
    </div>
  );
}
