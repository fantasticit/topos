import {
  ArrowLeft,
  ArrowRight,
  ListChecks,
  Settings as GearSix,
  PanelLeft as SidebarSimple,
} from '@topos/ui/icons.js';
import { useTaskManagement } from '@/features/conversation/index.js';
import { Button } from '@topos/ui/controls.js';

import type { AppShortcuts } from '@/features/preferences/model/index.js';
import { shortcutAriaKeys, shortcutLabel } from '@/features/preferences/index.js';
import styles from '@/shared/ui/layout.module.css';

/** 整个窗口都要够得着的入口，不属于任何一栏的内容。 */
export function ShellTitlebarTools(props: {
  readonly collapsed: boolean;
  readonly shortcuts: AppShortcuts;
  readonly history?: { canBack: boolean; canForward: boolean; goBack(): void; goForward(): void };
  readonly actions: {
    readonly toggleSidebar: () => void;
    readonly onNew: () => void;
    readonly onOpenSettings: () => void;
  };
}) {
  const sidebarShortcut = shortcutLabel(props.shortcuts.toggleSidebar);
  const management = useTaskManagement();
  const inbox = management?.mode === 'inbox';
  const modifier = /Mac/i.test(window.navigator.platform || window.navigator.userAgent)
    ? '⌘'
    : 'Ctrl+';
  const backLabel = `后退（${modifier}[）`,
    forwardLabel = `前进（${modifier}]）`;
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
      {props.collapsed ? null : (
        <>
          <Button
            type="text"
            htmlType="button"
            data-shell-more-toggle="true"
            aria-label="设置"
            title="设置"
            icon={<GearSix size={15} />}
            onClick={props.actions.onOpenSettings}
          />
          <Button
            type="text"
            aria-label="后退"
            title={backLabel}
            icon={<ArrowLeft size={15} />}
            disabled={!props.history?.canBack}
            disabledReason={`${backLabel}：没有可返回的页面`}
            onClick={props.history?.goBack}
          />
          <Button
            type="text"
            aria-label="前进"
            title={forwardLabel}
            icon={<ArrowRight size={15} />}
            disabled={!props.history?.canForward}
            disabledReason={`${forwardLabel}：没有可前往的页面`}
            onClick={props.history?.goForward}
          />
          {management ? (
            <Button
              type="text"
              aria-label={inbox ? '离开收件箱' : '进入收件箱'}
              title={inbox ? '离开收件箱' : '进入收件箱'}
              aria-pressed={inbox}
              icon={<ListChecks size={15} />}
              data-task-list-mode-toggle
              onClick={() => management.setMode(inbox ? 'list' : 'inbox')}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
