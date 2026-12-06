import type { MenuProps } from 'antd';

import type { UiSession } from '../model/session.js';
import styles from '../../../shared/ui/sidebar.module.css';
import type { TaskRowControls, TaskRowShortcut } from './task-row-controls.js';

type Items = NonNullable<MenuProps['items']>;

/**
 * 任务行右键菜单（U19）：重命名 · 置顶 / 取消置顶 · 标为已读 · 在新窗口打开 · 归档 · 删除。
 *
 * 只列此刻做得到的项（对应能力缺席即不出现）；「标为已读」只在这一行有未查看标记时出现
 * ——缺省态不摆一个点了没变化的动作。快捷键显示在右侧，未设置的不显示（U22）。
 */
export function taskRowMenu(
  session: UiSession,
  controls: TaskRowControls,
  startRename: () => void,
): { readonly items: Items; readonly run: (key: string) => void } {
  const pinned = controls.isPinned?.(session) === true;
  const tidy: Items = [
    controls.rename === undefined ? null : item('rename', '重命名', controls, 'rename'),
    controls.setPinned === undefined ? null : item('pin', pinned ? '取消置顶' : '置顶', controls),
    controls.markRead !== undefined && controls.isUnviewed?.(session.sessionId) === true
      ? item('mark-read', '标为已读', controls)
      : null,
    controls.openInWindow === undefined
      ? null
      : item('open-window', '在新窗口打开', controls, 'openInWindow'),
  ].filter((one) => one !== null);
  const destructive: Items = [
    controls.archive === undefined ? null : item('archive', '归档任务', controls, 'archive'),
    controls.remove === undefined
      ? null
      : { key: 'delete', label: <span data-task-row-action="delete">删除任务</span>, danger: true },
  ].filter((one) => one !== null);
  const items: Items = [
    ...tidy,
    ...(tidy.length > 0 && destructive.length > 0 ? [{ type: 'divider' as const }] : []),
    ...destructive,
  ];
  const run = (key: string) => {
    const actions: Record<string, (() => void) | undefined> = {
      rename: startRename,
      pin: () => void controls.setPinned?.(session, !pinned),
      'mark-read': () => controls.markRead?.(session.sessionId),
      'open-window': () => controls.openInWindow?.(session),
      archive: () => controls.archive?.(session.sessionId),
      delete: () => controls.remove?.(session),
    };
    actions[key]?.();
  };
  return { items, run };
}

function item(key: string, label: string, controls: TaskRowControls, shortcut?: TaskRowShortcut) {
  const keys = shortcut === undefined ? undefined : controls.shortcutLabels?.[shortcut];
  return {
    key,
    label: <span data-task-row-action={key}>{label}</span>,
    ...(keys === undefined || keys === ''
      ? {}
      : { extra: <kbd className={styles.menuKeys}>{keys}</kbd> }),
  };
}
