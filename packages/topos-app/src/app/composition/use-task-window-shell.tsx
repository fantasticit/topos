import type { ReactNode } from 'react';

import {
  ShowInMainWindow,
  TASK_WINDOW_GONE_ID,
  TaskWindowGoneBanner,
  useTaskWindowTitle,
} from '@/app/shell/TaskWindowChrome.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { taskWindowGone, type TaskWindowTarget } from './task-window.js';

/**
 * 任务窗口（U20）挂进工作区组合的那几格。主窗口里全部缺席，组合根照旧。
 *
 * - `trailing`：工作栏右侧「在主窗口中显示」；任务没了时不给（主窗口里也没有它了）。
 * - `banner`：任务在别处被归档或删除时的横幅（T116）。
 * - `inputLockedBy`：同一时刻输入区整块停用，读屏经横幅那段文字读到原因。
 */
export function useTaskWindowShell(
  target: TaskWindowTarget | undefined,
  live: {
    readonly connected: boolean;
    readonly bootstrapped: boolean;
    readonly sessions: readonly UiSession[];
  },
  current: Pick<UiSession, 'preview'> | undefined,
): {
  readonly trailing: ReactNode;
  readonly banner: ReactNode;
  readonly inputLockedBy: string | undefined;
} {
  const gone = taskWindowGone(target, live);
  useTaskWindowTitle(target !== undefined && !gone, current?.preview);
  return {
    trailing: target === undefined || gone ? undefined : <ShowInMainWindow target={target} />,
    banner: gone ? <TaskWindowGoneBanner /> : null,
    inputLockedBy: gone ? TASK_WINDOW_GONE_ID : undefined,
  };
}
