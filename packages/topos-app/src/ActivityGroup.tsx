import { CheckCircle2, ChevronDown } from 'lucide-react';
import { useState } from 'react';

import { ProcessCard } from './ProcessCard.js';
import { cx } from './cx.js';
import type { GuiRow } from './transcript-model.js';
import styles from './activity-group.module.css';

/**
 * 一段连续到达的普通活动。它只降低视觉密度，不排序、不合并、更不改写事件。
 */
export function ActivityGroup(props: {
  rows: readonly GuiRow[];
  onOpenLibrary?: (() => void) | undefined;
}) {
  const [picked, setPicked] = useState<boolean | null>(null);
  const open = picked ?? false;
  const count = props.rows.length;
  return (
    <section
      className={styles.group}
      data-activity-group="true"
      data-activity-count={String(count)}
      data-activity-state="completed"
    >
      <div
        role="button"
        tabIndex={0}
        className={styles.head ?? ''}
        aria-expanded={open}
        data-activity-toggle=""
        onClick={() => {
          setPicked(!open);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setPicked(!open);
          }
        }}
      >
        <span className={styles.mark} aria-hidden="true">
          <CheckCircle2 />
        </span>
        <span className={styles.title}>已完成</span>
        <span className={styles.count}>{`${String(count)} 项活动`}</span>
        <ChevronDown className={cx(styles.chevron, open ? styles.chevronOpen : undefined)} />
      </div>
      {open ? (
        <div className={styles.content} data-activity-content="">
          {props.rows.map((row) => (
            <ProcessCard key={row.id} row={row} onOpenLibrary={props.onOpenLibrary} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
