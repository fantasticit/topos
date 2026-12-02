import type { LucideIcon } from '@topos/ui/icons.js';
import styles from './collaboration-pane.module.css';

/**
 * 一个页签的标签：图标 + 名字 + 数量。
 *
 * **`data-tab` 是定位口**，用例按它找（可访问名里带着数量，按名字找等于把骨架
 * 用例绑死在"今天这一屏上有几个 Agent"上）。
 */

export function TabLabel(props: {
  readonly tab: 'catalog' | 'teams' | 'external';
  readonly icon: LucideIcon;
  readonly label: string;
  readonly count?: number | undefined;
}) {
  const Icon = props.icon;
  return (
    <span
      className={styles.tabLabel}
      data-tab={props.tab}
      {...(props.count === undefined ? {} : { 'data-count': props.count })}
    >
      <Icon size={15} />
      {props.label}
      {props.count === undefined ? null : <em>{props.count}</em>}
    </span>
  );
}
