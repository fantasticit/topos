import { Button } from '@topos/ui/controls.js';
import { Trash2 as Trash } from '@topos/ui/icons.js';
import type { ReactElement } from 'react';

import styles from '@/features/conversation/ui/transcript/app-transcript.module.css';
import { type QueuedItem } from '@/platform/host/contracts/queued-item.js';
import { MentionText } from '@/shared/ui/MentionText.js';

/** 组合根接排队端口那一下：撤下沿用排队项那一个动作；没连上后台服务即什么都不画。 */
export function pendingSteersOf(
  queue:
    | {
        readonly items: readonly QueuedItem[];
        readonly onRemove: (id: string) => void;
      }
    | undefined,
): ReactElement | null {
  return queue === undefined ? null : (
    <PendingSteers items={queue.items} onRemove={queue.onRemove} />
  );
}

/**
 * **等着并入这一轮的插话（U08）**，画在转录末尾。
 *
 * 每一句带「插话」标签与「将在当前步骤结束后并入本轮」，并入前可撤下（沿用队列项那一个动作）。
 * 并入的那一刻它离开队列快照，转录里随之出现那一句（同样带标签、不再带状态句）——同一句话同一时刻
 * 只在一处。一句都没有就整块不渲染。
 */
export function PendingSteers(props: {
  readonly items: readonly QueuedItem[];
  readonly onRemove?: ((id: string) => void) | undefined;
}): ReactElement | null {
  const steers = props.items.filter((item) => item.delivery === 'steer');
  if (steers.length === 0) {
    return null;
  }
  return (
    <div className={styles.pendingSteers} data-pending-steers="true">
      {steers.map((item) => (
        <article
          key={item.id}
          className={styles.userTurn}
          data-role="user"
          data-delivery="steer"
          data-pending-steer={item.id}
        >
          <div data-wallpaper-surface className={styles.userBubble} data-selectable>
            <span className={styles.steerTag}>插话</span>
            <MentionText text={item.text} />
            <span className={styles.steerNote} role="status">
              将在当前步骤结束后并入本轮
            </span>
          </div>
          {props.onRemove === undefined ? null : (
            <div className={styles.userActions}>
              <Button
                type="text"
                size="small"
                data-pending-steer-action="remove"
                aria-label="撤下此项"
                title="撤下此项"
                onClick={() => {
                  props.onRemove?.(item.id);
                }}
              >
                <Trash size={15} aria-hidden="true" />
              </Button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
