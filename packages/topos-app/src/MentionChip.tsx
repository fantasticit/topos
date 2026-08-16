import type { Mention } from './mention.js';
import styles from './mention-chip.module.css';

export function MentionChip(props: { mention: Mention; editable?: boolean }) {
  return (
    <span
      className={styles.chip}
      data-mention-kind={props.mention.kind}
      data-mention-id={props.mention.id}
      data-mention-label={props.mention.label}
    >
      {props.mention.label}
    </span>
  );
}
