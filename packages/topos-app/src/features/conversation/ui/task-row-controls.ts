import { createContext, useContext } from 'react';

import type { UiSession } from '../model/session.js';

/**
 * 侧栏任务行上的整理动作（U18 / U19）。
 *
 * **每一样都是可选的，不给即那一项不出现**——与归档钮「没有能力就别摆按钮」同一条：
 * 没连上后台服务时改名、置顶、删除都做不到，菜单里就不该有它们。
 *
 * 走上下文而不是一层层传 props：行组件分散在工作区分组、状态分组、折栏浮层三处，
 * 逐层透传等于每加一项就改四个文件。
 */
export interface TaskRowControls {
  /** 有未查看的结果（完成或进入待确认后还没打开过）。 */
  readonly isUnviewed?: ((sessionId: string) => boolean) | undefined;
  /** 用户自己置顶了它（插件下发的固定项不算，那一份用户改不动）。 */
  readonly isPinned?: ((session: UiSession) => boolean) | undefined;
  readonly rename?: ((session: UiSession, title: string) => Promise<void>) | undefined;
  readonly setPinned?: ((session: UiSession, pinned: boolean) => Promise<void>) | undefined;
  readonly markRead?: ((sessionId: string) => void) | undefined;
  readonly openInWindow?: ((session: UiSession) => void) | undefined;
  readonly archive?: ((sessionId: string) => void) | undefined;
  readonly remove?: ((session: UiSession) => void) | undefined;
  /** 菜单右侧显示的快捷键（U22）；未设置的项不给。 */
  readonly shortcutLabels?: Readonly<Partial<Record<TaskRowShortcut, string>>> | undefined;
  /**
   * 「重命名当前任务」快捷键的请求：哪一条、第几次。行看到点名自己且次数变了就进入改名。
   * 带次数是为了同一条连按两次也能再进一次。
   */
  readonly renameRequest?: { readonly sessionId: string; readonly nonce: number } | undefined;
  /** 行已接下这次改名请求：清掉它，免得行重新挂载时又进一次改名。 */
  readonly consumeRenameRequest?: (() => void) | undefined;
}

export type TaskRowShortcut = 'rename' | 'openInWindow' | 'archive';

export const TaskRowControlsContext = createContext<TaskRowControls>({});

export function useTaskRowControls(): TaskRowControls {
  return useContext(TaskRowControlsContext);
}
