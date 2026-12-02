import type { ComponentType } from 'react';
import styles from './workspace-settings-page.module.css';
import { useTaskRuntime } from '@/features/conversation/index.js';
import { WorkspaceCenter } from '@/features/workspaces/index.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';

/** 设置注册只接收页面上下文，运行端口经所属模块的公开上下文注入。 */
export const WorkspaceSettingsPage: ComponentType<SettingsPageContext> = () => {
  const runtime = useTaskRuntime();
  return (
    <div className={styles.page}>
      <WorkspaceCenter runtime={{ ...runtime, connected: runtime.bridge !== undefined }} />
    </div>
  );
};
