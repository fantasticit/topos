import { TriangleAlert as Warning } from '@topos/ui/icons.js';
import { useId } from 'react';

import type { ShownRejection } from '@/features/capabilities/model/command-rejection.js';
import styles from './rejected-commands.module.css';

/**
 * 卡内「未生效的命令」一段（design §23.6 S-PLUGIN-A2-02 / 04）。
 *
 * **没有条目时整段不画**：缺省态不摆标记，不出现「0 条」。段落是纯说明，不带按钮、
 * 不进 Tab 顺序；它是带标题的 group，条目是 `<ul>`，命令名与理由在同一 `<li>`。
 * 命令名与理由都可以划选复制（`data-selectable`）——用户下一步多半是拿它去问人。
 * 理由不截断、不折叠：它是这一段唯一的产出。
 */
export function RejectedCommands(props: { readonly items: readonly ShownRejection[] }) {
  const titleId = useId();
  if (props.items.length === 0) {
    return null;
  }
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className={styles.rejects}
      data-command-rejections={String(props.items.length)}
    >
      <div className={styles.head}>
        <Warning size={14} aria-hidden="true" className={styles.icon} />
        <span id={titleId}>未生效的命令</span>
        <span className={styles.count}>{props.items.length} 条</span>
      </div>
      <ul className={styles.list} data-selectable>
        {props.items.map((item) => (
          <li key={item.key} data-command-rejected={item.name}>
            <code className={styles.name}>
              {item.name === '' ? '（未命名的命令）' : `/${item.name}`}
            </code>
            <p className={styles.reason}>{item.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
