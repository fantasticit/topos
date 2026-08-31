import { useContext, type MouseEvent } from 'react';

import type { Mention } from './mention.js';
import styles from './mention-chip.module.css';
import { appUiExtensions } from './ui-extensions.js';
import { TranscriptExtensionContext } from './ui-transcript-context.js';

export function MentionChip(props: {
  mention: Mention;
  editable?: boolean;
  onOpen?: (id: string) => void;
}) {
  const context = useContext(TranscriptExtensionContext);
  const source = appUiExtensions.keyed('mention.source', props.mention.kind);
  const sourceOpen = source?.open;
  const open =
    props.onOpen ??
    (sourceOpen === undefined || context.services === undefined || source === undefined
      ? undefined
      : () => {
          void Promise.resolve()
            .then(() =>
              sourceOpen(props.mention, {
                owner: source.owner,
                services: context.services?.(source.owner) ?? {},
              }),
            )
            .catch((error: unknown) =>
              context.services?.(source.owner).feedback?.error(String(error)),
            );
        });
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
            tabIndex: 0,
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                open(props.mention.id);
              }
            },
            onClick: (event: MouseEvent<HTMLSpanElement>) => {
              event.preventDefault();
              event.stopPropagation();
              open(props.mention.id);
            },
          })}
    >
      {props.mention.label}
    </span>
  );
}
