import { type ComposerQueueProps } from '@/features/conversation/model/queue/composer-queue.js';
/**
 * **排队条**：这条会话里还没执行的那些话。
 *
 * 位置在输入框正上方（`ComposerDock`），因为它答的是"我刚说的那几句在哪儿"——
 * 与输入框是同一件事的两半。**一项都没排就整条不渲染**：一个空壳会让人以为
 * 功能坏了，而不是"现在没有"（同 `ActiveDock` 的裁决）。
 *
 * ## 拖拽改序对外只有一种表达：新的全量身份顺序
 *
 * 拖拽在这一层就换算成完整的 `ids`，与宿主那条 RPC 一字不差
 * （`session.queue.reorder`）。理由是出队随时可能发生——泵会认领队首，放行失败还会
 * 把它塞回队首——所以"从第 i 个挪到第 j 个"这种说法在送达时可能已经指错人。
 *
 * 行本身是拖拽把手；键盘用户可聚焦一行后用 Alt+↑ / Alt+↓ 完成同一件事，不额外占用
 * 两枚常驻按钮。编辑同样不在这里另造一个纯文本输入框，而是把整项交回主编辑器。
 */
import { Button } from 'antd';
import { ArrowElbowDownRight, DotsSixVertical, Pencil, Trash } from '@phosphor-icons/react';
import {
  useEffect,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';

import styles from '@/features/conversation/ui/queue/composer-queue.module.css';
import { type QueuedItem } from '@/platform/host/contracts/queued-item.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { MentionText } from '@/shared/ui/MentionText.js';

const DESKTOP_PET_CLEARANCE_VAR = '--desktop-pet-clearance';

/**
 * 把队列实际占掉的高度交给同一输入坞里的桌宠。
 *
 * 这里量而不按行数推：队列有最大高度与滚动条，行高还会受缩放、字体和主题边框影响；
 * 推出来的常数迟早会让宠物重新落回操作按钮上。变量写在 dock 上，普通与外部会话里的
 * 输入框都能沿继承链读到同一份结果。
 */
function useDesktopPetClearance(active: boolean): (node: HTMLDivElement | null) => void {
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!active || bar === null) {
      return undefined;
    }
    const dock = bar.closest<HTMLElement>('[data-composer-dock]');
    if (dock === null) {
      return undefined;
    }
    const publish = (): void => {
      const margin = Number.parseFloat(window.getComputedStyle(bar).marginBottom);
      const clearance = Math.ceil(
        bar.getBoundingClientRect().height + (Number.isFinite(margin) ? margin : 0),
      );
      dock.style.setProperty(DESKTOP_PET_CLEARANCE_VAR, `${String(clearance)}px`);
    };
    const clear = (): void => {
      dock.style.removeProperty(DESKTOP_PET_CLEARANCE_VAR);
    };
    publish();
    const Observer = globalThis.ResizeObserver;
    if (typeof Observer !== 'function') {
      return clear;
    }
    const observer = new Observer(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      clear();
    };
  }, [active, bar]);
  return setBar;
}

/** 把第 `index` 项与它的邻居对调，给出新的全量顺序。 */
function swapped(items: readonly QueuedItem[], index: number, delta: number): readonly string[] {
  const ids = items.map((item) => item.id);
  const target = index + delta;
  const moving = ids[index];
  const neighbour = ids[target];
  if (moving === undefined || neighbour === undefined) {
    return ids;
  }
  ids[index] = neighbour;
  ids[target] = moving;
  return ids;
}

export function ComposerQueue(props: ComposerQueueProps): ReactElement | null {
  const [dragging, setDragging] = useState<string | null>(null);
  const barRef = useDesktopPetClearance(props.items.length > 0);
  if (props.items.length === 0) {
    return null;
  }
  return (
    <div ref={barRef} className={styles.bar} data-queue-bar="" aria-label="排队中的任务">
      <ul className={styles.list}>
        {props.items.map((item, index) => (
          <QueueRow
            key={item.id}
            item={item}
            index={index}
            total={props.items.length}
            dragging={dragging === item.id}
            onDragStart={(event) => {
              setDragging(item.id);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', item.id);
            }}
            onDragEnd={() => {
              setDragging(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging !== null && dragging !== item.id) {
                props.onReorder(movedTo(props.items, dragging, item.id));
              }
              setDragging(null);
            }}
            onEdit={() => {
              props.onRecall(item);
            }}
            onMove={(delta) => {
              props.onReorder(swapped(props.items, index, delta));
            }}
            onPromote={() => {
              props.onPromote(item.id);
            }}
            onRemove={() => {
              props.onRemove(item.id);
            }}
          />
        ))}
      </ul>
    </div>
  );
}

interface QueueRowProps {
  readonly item: QueuedItem;
  readonly index: number;
  readonly total: number;
  readonly dragging: boolean;
  readonly onEdit: () => void;
  readonly onMove: (delta: number) => void;
  readonly onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (event: DragEvent<HTMLLIElement>) => void;
  readonly onPromote: () => void;
  readonly onRemove: () => void;
}

function QueueRow(props: QueueRowProps): ReactElement {
  return (
    <li
      className={`${styles.row ?? ''} ${props.dragging ? (styles.dragging ?? '') : ''}`}
      data-queue-item=""
      draggable
      tabIndex={0}
      // 同一段字在下面走的是芯片；读屏这一路此前听到的是一串花括号。
      aria-label={`${mentionPlainText(props.item.text)}，可拖拽排序`}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }}
      onDrop={props.onDrop}
      onKeyDown={(event) => handleRowKey(event, props)}
    >
      <DotsSixVertical className={styles.queueIcon ?? ''} size={16} aria-hidden="true" />
      <span className={styles.text} data-selectable>
        <MentionText text={props.item.text} />
      </span>
      <span className={styles.actions}>
        {/* 后果写进 title：这个按钮会**中止**当前运行，光看四个字看不出来。 */}
        <RowButton
          name="promote"
          label="立即执行"
          title="立即执行：将中止当前运行，优先处理此项"
          onClick={props.onPromote}
        >
          <ArrowElbowDownRight size={15} aria-hidden="true" />
        </RowButton>
        <RowButton name="edit" label="编辑此项" onClick={props.onEdit}>
          <Pencil size={15} aria-hidden="true" />
        </RowButton>
        <RowButton name="remove" label="撤下此项" onClick={props.onRemove}>
          <Trash size={15} aria-hidden="true" />
        </RowButton>
      </span>
    </li>
  );
}

function handleRowKey(event: KeyboardEvent<HTMLLIElement>, props: QueueRowProps): void {
  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) {
    return;
  }
  const delta = event.key === 'ArrowUp' ? -1 : 1;
  if (props.index + delta < 0 || props.index + delta >= props.total) {
    return;
  }
  event.preventDefault();
  props.onMove(delta);
}

function RowButton(props: {
  readonly name: string;
  readonly label: string;
  readonly title?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Button
      type="text"
      size="small"
      className={styles.action ?? ''}
      data-queue-action={props.name}
      aria-label={props.label}
      title={props.title ?? props.label}
      disabled={props.disabled === true}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  );
}

function movedTo(
  items: readonly QueuedItem[],
  movingId: string,
  targetId: string,
): readonly string[] {
  const ids = items.map((item) => item.id);
  const from = ids.indexOf(movingId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) {
    return ids;
  }
  const [moving] = ids.splice(from, 1);
  if (moving === undefined) {
    return ids;
  }
  ids.splice(to, 0, moving);
  return ids;
}
