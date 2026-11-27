import { ChevronDown as CaretDown } from '@topos/ui/icons.js';
import { useState, type ReactNode } from 'react';

import { durationTextOf } from '@/shared/lib/moment-text.js';
import { cx } from '@/shared/lib/cx.js';
import styles from '@/features/conversation/ui/transcript/turn-process-summary.module.css';

/** 成功轮次答复之前的一行过程摘要。 */
export function TurnProcessSummary(props: {
  count: number;
  durationMs?: number | undefined;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const toggle = () => {
    setOpen((value) => !value);
  };
  return (
    <section className={styles.summary} data-turn-process-group="true">
      <div
        role="button"
        tabIndex={0}
        className={styles.toggle}
        data-turn-process-summary="true"
        data-process-count={String(props.count)}
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggle();
          }
        }}
      >
        <span className={styles.state}>已完成</span>
        {props.durationMs === undefined ? null : (
          <span className={styles.duration} data-assistant-duration={String(props.durationMs)}>
            用时 {durationTextOf(props.durationMs)}
          </span>
        )}
        <span className={styles.overview}>查看执行过程</span>
        <CaretDown
          size={14}
          aria-hidden="true"
          className={cx(styles.caret, open ? styles.caretOpen : undefined)}
        />
      </div>
      {open ? (
        <div className={styles.content} data-turn-process-content="true">
          {props.children}
        </div>
      ) : null}
    </section>
  );
}
