import { Info } from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { useEffect } from 'react';

import type { TaskWindowTarget } from '@/app/composition/task-window.js';
import { openTaskWindow } from '@/platform/desktop/open-task-window.js';
import { retitleTaskWindow } from '@/platform/desktop/task-window.js';
import { appMessage } from '@/shared/ui/app-statics.js';
import styles from './task-window.module.css';

/** 任务没了时输入区经它读到原因（`aria-describedby`）。 */
export const TASK_WINDOW_GONE_ID = 'task-window-gone';

/** 工作栏右侧：把主窗口带到前台并打开这条任务（原生壳既有的那条导航）。 */
export function ShowInMainWindow(props: { readonly target: TaskWindowTarget }) {
  const { workspaceId, sessionId } = props.target;
  return (
    <Button
      type="text"
      htmlType="button"
      className={styles.showInMain ?? ''}
      data-task-window-show-main="true"
      onClick={() => {
        void openTaskWindow(workspaceId, sessionId).catch(() => {
          void appMessage().error('无法返回任务，请在主窗口打开。');
        });
      }}
    >
      在主窗口中显示
    </Button>
  );
}

/** 任务在别处被归档或删除：正文只读、输入区停用，这一条说明原因。 */
export function TaskWindowGoneBanner() {
  return (
    <div role="status">
      <div className={styles.banner} data-task-window-gone="true">
        <span className={styles.glyph} aria-hidden="true">
          <Info size={16} />
        </span>
        <p id={TASK_WINDOW_GONE_ID} className={styles.text}>
          该任务已在其他窗口中归档或删除。关闭此窗口不会影响其他任务。
        </p>
      </div>
    </div>
  );
}

/** 窗口标题跟着任务名走（改名之后系统窗口菜单、任务切换器里看到的也是新名字）。 */
export function useTaskWindowTitle(enabled: boolean, title: string | undefined): void {
  useEffect(() => {
    if (enabled && title !== undefined && title !== '') {
      void retitleTaskWindow(title).catch(() => undefined);
    }
  }, [enabled, title]);
}
