import type { MouseEvent } from 'react';

import type { Mention } from '../lib/mention.js';
import styles from './mention-chip.module.css';

export function MentionChip(props: {
  mention: Mention;
  editable?: boolean;
  onOpen?: (id: string) => void;
}) {
  const open = props.onOpen;
  return (
    <span
      className={styles.chip}
      data-mention-kind={props.mention.kind}
      data-mention-id={props.mention.id}
      data-mention-label={props.mention.label}
      {...(open === undefined
        ? {}
        : {
            'data-mention-open': 'true',
            role: 'button',
            onClick: (event: MouseEvent<HTMLSpanElement>) => {
              event.preventDefault();
              event.stopPropagation();
              open(props.mention.id);
            },
          })}
    >
      {props.mention.kind === 'agent' ? '@' : null}
      {props.mention.label}
    </span>
  );
}
