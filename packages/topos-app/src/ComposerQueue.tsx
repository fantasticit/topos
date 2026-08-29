/**
 * **排队条**：这条会话里还没执行的那些话。
 *
 * 位置在输入框正上方（`ComposerDock`），因为它答的是"我刚说的那几句在哪儿"——
 * 与输入框是同一件事的两半。**一项都没排就整条不渲染**：一个空壳会让人以为
 * 功能坏了，而不是"现在没有"（同 `ActiveDock` 的裁决）。
 *
 * ## 改序对外只有一种表达：新的全量身份顺序
 *
 * 上移 / 下移在这一层就换算成完整的 `ids`，与宿主那条 RPC 一字不差
 * （`session.queue.reorder`）。理由是出队随时可能发生——泵会认领队首，放行失败还会
 * 把它塞回队首——所以"从第 i 个挪到第 j 个"这种说法在送达时可能已经指错人。
 *
 * ## 拖拽还没做
 *
 * 键盘可达的上移 / 下移**先做**：本仓在无障碍上的既有立场（`aria-busy`、
 * `aria-keyshortcuts` 那几处）不允许一件事只有鼠标一条路。拖拽押在真机验证之后
 * ——Tauri v2 的 `dragDropEnabled` 缺省接管 OS 拖放，会吞掉 HTML5 的 dragstart，
 * 而仓里唯一依赖它的地方（拖文件进输入框）没有任何用例证明它在真壳里还生效。
 */
import { useState, type ReactElement } from 'react';
import { Button, Input } from 'antd';

import type { QueuedItem } from './session-queue.js';
import styles from './composer-queue.module.css';

export interface ComposerQueueProps {
  readonly items: readonly QueuedItem[];
  /** 立即执行：中止当前运行，优先处理这一项。 */
  readonly onPromote: (id: string) => void;
  readonly onRemove: (id: string) => void;
  readonly onUpdate: (id: string, text: string) => void;
  /** 新的全量身份顺序。 */
  readonly onReorder: (ids: readonly string[]) => void;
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
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  if (props.items.length === 0) {
    return null;
  }
  const shown = expanded ? props.items : props.items.slice(0, 1);
  return (
    <div className={styles.bar} data-queue-bar="" aria-label="排队中的任务">
      <Button
        type="text"
        size="small"
        className={styles.toggle ?? ''}
        data-queue-action="toggle"
        aria-expanded={expanded}
        aria-label={expanded ? '收起排队列表' : '展开排队列表'}
        onClick={() => {
          setExpanded(!expanded);
        }}
      >
        排队中 {props.items.length} 项
      </Button>
      <ul className={styles.list}>
        {shown.map((item, index) => (
          <QueueRow
            key={item.id}
            item={item}
            index={index}
            total={props.items.length}
            editing={editing === item.id}
            onEdit={() => {
              setEditing(item.id);
            }}
            onCancelEdit={() => {
              setEditing(null);
            }}
            onSave={(text) => {
              setEditing(null);
              props.onUpdate(item.id, text);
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
  readonly editing: boolean;
  readonly onEdit: () => void;
  readonly onCancelEdit: () => void;
  readonly onSave: (text: string) => void;
  readonly onMove: (delta: number) => void;
  readonly onPromote: () => void;
  readonly onRemove: () => void;
}

function QueueRow(props: QueueRowProps): ReactElement {
  return (
    <li className={styles.row} data-queue-item="">
      {props.editing ? (
        <QueueRowEditor
          text={props.item.text}
          onSave={props.onSave}
          onCancel={props.onCancelEdit}
        />
      ) : (
        <span className={styles.text} data-selectable>
          {props.item.text}
        </span>
      )}
      <span className={styles.actions}>
        <RowButton
          name="up"
          label="上移一位"
          disabled={props.index === 0}
          onClick={() => {
            props.onMove(-1);
          }}
        >
          ↑
        </RowButton>
        <RowButton
          name="down"
          label="下移一位"
          disabled={props.index === props.total - 1}
          onClick={() => {
            props.onMove(1);
          }}
        >
          ↓
        </RowButton>
        {/* 后果写进 title：这个按钮会**中止**当前运行，光看四个字看不出来。 */}
        <RowButton
          name="promote"
          label="立即执行"
          title="立即执行：将中止当前运行，优先处理此项"
          onClick={props.onPromote}
        >
          ↳
        </RowButton>
        <RowButton name="edit" label="修改内容" onClick={props.onEdit}>
          ✎
        </RowButton>
        <RowButton name="remove" label="撤下此项" onClick={props.onRemove}>
          ✕
        </RowButton>
      </span>
    </li>
  );
}

function RowButton(props: {
  readonly name: string;
  readonly label: string;
  readonly title?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: string;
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

/**
 * 行内改文本。**Enter 保存、Esc 一个字都不提交**——与输入框那条快捷键一致。
 *
 * 位置不动：改完仍在原处。挪到队尾会让"改一个错别字"变成"重新排队"。
 */
function QueueRowEditor(props: {
  readonly text: string;
  readonly onSave: (text: string) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(props.text);
  return (
    <Input
      size="small"
      className={styles.editor ?? ''}
      data-queue-editor=""
      aria-label="修改排队内容"
      value={draft}
      autoFocus
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          props.onSave(draft);
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          props.onCancel();
        }
      }}
    />
  );
}
