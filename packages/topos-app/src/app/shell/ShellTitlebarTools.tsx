import {
  Ellipsis as DotsThree,
  Settings as GearSix,
  SquarePen as NotePencil,
  PanelLeft as SidebarSimple,
} from '@topos/ui/icons.js';
import { Dropdown } from 'antd';
import { Button } from '@topos/ui/controls.js';

import type { AppShortcuts } from '@/features/preferences/model/index.js';
import { shortcutAriaKeys, shortcutLabel } from '@/features/preferences/index.js';
import styles from '@/shared/ui/layout.module.css';

/** 整个窗口都要够得着的入口，不属于任何一栏的内容。 */
export function ShellTitlebarTools(props: {
  readonly collapsed: boolean;
  readonly shortcuts: AppShortcuts;
  readonly actions: {
    readonly toggleSidebar: () => void;
    readonly onNew: () => void;
    readonly onOpenSettings: () => void;
  };
}) {
  const sidebarShortcut = shortcutLabel(props.shortcuts.toggleSidebar);
  const newTaskShortcut = shortcutLabel(props.shortcuts.newTask);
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
        icon={<SidebarSimple size={15} />}
        onClick={props.actions.toggleSidebar}
      />
      {props.collapsed ? (
        <Button
          type="text"
          htmlType="button"
          data-titlebar-new-task="true"
          aria-label="新建任务"
          aria-keyshortcuts={shortcutAriaKeys(props.shortcuts.newTask)}
          title={`新建任务${newTaskShortcut === '' ? '' : `（${newTaskShortcut}）`}`}
          icon={<NotePencil size={15} />}
          onClick={props.actions.onNew}
        />
      ) : null}
      <Dropdown
        trigger={['click']}
        menu={{
          items: [{ key: 'settings', label: '设置', icon: <GearSix size={16} /> }],
          onClick: ({ key }) => {
            if (key === 'settings') {
              props.actions.onOpenSettings();
            }
          },
        }}
      >
        <Button
          type="text"
          htmlType="button"
          data-shell-more-toggle="true"
          aria-label="更多操作"
          title="更多操作"
          icon={<DotsThree size={15} />}
        />
      </Dropdown>
    </div>
  );
}
