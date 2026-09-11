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
      {/*
       * **名字单独一层，好让它在挤不下的时候省略而不是被硬切。**
       *
       * 芯片是 `inline-flex`，`text-overflow` 对 flex 容器直接生的匿名文本不生效；
       * 列表行、命令面板那种单行截断的地方于是只能把芯片从中间裁断。包一层块级文本
       * 之后，退化形态是"名字后面一个省略号"——任何一档都不会露出内部记法。
       */}
      <span className={styles.label}>{props.mention.label}</span>
    </span>
  );
}
