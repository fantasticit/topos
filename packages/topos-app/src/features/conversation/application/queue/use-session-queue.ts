import type { ConversationService } from '@/features/conversation/model/conversation-service.js';
/**
 * **把排队条接到宿主上**：当前会话排着什么、以及对它的四种操作。
 *
 * 做成一个 port 而不是往每一层加五个 props，与 `SummonPort` 同一模式：
 * `App → AppShell → ComposerDock → ComposerQueue` 这条链上每一层只多认识一个名字。
 *
 * **没连上后台服务、或者还没有当前会话时返回 `undefined`**，那一档 `ComposerQueue`
 * 整个不渲染——摆一根点了没反应的条比不摆更糟。
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { type ComposerQueueProps } from '@/features/conversation/model/queue/composer-queue.js';
import { type QueueReceipt } from '@/features/conversation/model/queue/queue-types.js';
import {
  queuedItemsOf,
  type QueueSnapshots,
} from '@/features/conversation/model/queue/session-queue.js';
import { type QueuedItem } from '@/platform/host/contracts/queued-item.js';

/** 排队条要的全部东西。形状与 `ComposerQueue` 的入参一致，好让它一行接上去。 */
export type SessionQueuePort = ComposerQueueProps & {
  readonly editing?: QueuedItem | undefined;
  /** 返回 true 表示这次提交是在保存队列编辑，不应再创建新消息。 */
  readonly onCommitEdit: (text: string, imageAttachmentPaths?: readonly string[]) => boolean;
};

interface QueueEdit {
  readonly sessionId: string;
  readonly item: QueuedItem;
}

function visibleEditing(
  editing: QueueEdit | null,
  sessionId: string,
  items: readonly QueuedItem[],
) {
  return editing?.sessionId === sessionId && items.some((item) => item.id === editing.item.id)
    ? editing.item
    : undefined;
}

function useLatest<T>(value: T): { current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

function clearStarting(
  token: number,
  tokenRef: { readonly current: number },
  keyRef: { current: string | undefined },
): void {
  if (token === tokenRef.current) {
    keyRef.current = undefined;
  }
}

function sameScope(
  current: { readonly service: ConversationService | undefined; readonly sessionId: string | null },
  service: ConversationService,
  sessionId: string,
): boolean {
  return current.service === service && current.sessionId === sessionId;
}

function useQueueEditCleanup(
  service: ConversationService | undefined,
  sessionId: string | null,
  editingRef: { readonly current: QueueEdit | null },
  startTokenRef: { current: number },
  startingKeyRef: { current: string | undefined },
  setEditing: (value: QueueEdit | null) => void,
): void {
  useEffect(
    () => () => {
      const editing = editingRef.current;
      startTokenRef.current += 1;
      startingKeyRef.current = undefined;
      if (service !== undefined && editing?.sessionId === sessionId) {
        void service.cancelQueuedEdit(sessionId, editing.item.id).catch(() => undefined);
      }
      setEditing(null);
    },
    [service, editingRef, sessionId, setEditing, startingKeyRef, startTokenRef],
  );
}

/**
 * 宿主拒绝时那一句。**三段齐**（发生了什么 / 为什么 / 下一步），
 * 见 `control/rules/user-facing-copy.md`。
 *
 * 少了它就是 `design.md` D7 要防的那个形态：用户点了「修改内容」、敲下回车，编辑框
 * 收起、文本一个字没变，而屏幕上没有任何一处说得出为什么。
 */
const REFUSALS: Readonly<Record<string, string>> = {
  'already-dispatched':
    '这一项刚刚开始执行，已经改不动了。它会照原样跑完；如果不想要这次结果，请在它跑起来之后按停止。',
  preapproved:
    '这一项来自无人值守能力，带着预先批准的执行权限，内容不能在这里改写。需要调整请打开创建它的插件页面。',
  'not-found': '这一项已经不在队列里了，可能刚被执行或撤下。列表会在后台服务下一次推送时自动更新。',
  'another-item-editing': '已有另一项正在输入框中编辑。请先保存或取消当前修改，再编辑这一项。',
};

/** 「立即执行」时当前那一轮还没起来——不是失败，但也不能假装掐掉了什么。 */
const PROMOTED_WITHOUT_ABORT =
  '当前这一轮尚未开始，已把这一项排到队首，它会在这一轮结束后立即执行。';

function acceptQueueReceipt(receipt: QueueReceipt, onNotice: (message: string) => void): boolean {
  if (!receipt.ok) {
    onNotice(REFUSALS[receipt.reason ?? ''] ?? '这一项没能改动，请稍后重试。');
    return false;
  }
  if (receipt.aborted === false) {
    onNotice(PROMOTED_WITHOUT_ABORT);
  }
  return true;
}

export function useSessionQueue(
  service: ConversationService | undefined,
  sessionId: string | null,
  queues: QueueSnapshots,
  /** 拒绝与失败都从这里说出去。**不给即静默**，而静默正是这一层最该避免的。 */
  onNotice: (message: string) => void,
  /** 宿主锁住原队列项后，把内容交给唯一的主编辑器。 */
  onRecall: (text: string) => void,
): SessionQueuePort | undefined {
  const [editing, setEditing] = useState<QueueEdit | null>(null);
  const editingRef = useLatest(editing);
  const scopeRef = useLatest({ service, sessionId });
  const startTokenRef = useRef(0);
  const startingKeyRef = useRef<string | undefined>(undefined);
  const noticeRef = useLatest(onNotice);
  const recallRef = useLatest(onRecall);
  useQueueEditCleanup(service, sessionId, editingRef, startTokenRef, startingKeyRef, setEditing);
  return useMemo(() => {
    if (service === undefined || sessionId === null) {
      return undefined;
    }
    const items = queuedItemsOf({ queues }, sessionId);
    /*
     * **列表本身不乐观改**：屏幕上那一份以随后广播回来的快照为准，而不是以"我点过
     * 什么"为准——宿主是唯一真相源，本地先改一遍只会在它拒绝时留下一个与事实不符
     * 的列表。但**回执必须收**：拒绝要说出口，异常要报出来。
     */
    const accept = (receipt: QueueReceipt) => acceptQueueReceipt(receipt, noticeRef.current);
    const failed = (error: unknown): void => {
      noticeRef.current(error instanceof Error ? error.message : String(error));
    };
    const settle = (task: Promise<QueueReceipt>): void => {
      void task.then(accept).catch(failed);
    };
    return {
      items,
      editing: visibleEditing(editing, sessionId, items),
      onPromote: (id) => {
        settle(service.promoteQueued(sessionId, id));
      },
      onRemove: (id) => {
        settle(service.removeQueued(sessionId, id));
      },
      onRecall: (item) => {
        const key = `${sessionId}\0${item.id}`;
        if (startingKeyRef.current === key) {
          return;
        }
        startingKeyRef.current = key;
        const token = ++startTokenRef.current;
        void service
          .beginQueuedEdit(sessionId, item.id)
          .then((receipt) => {
            if (!accept(receipt)) {
              clearStarting(token, startTokenRef, startingKeyRef);
              return;
            }
            if (
              token !== startTokenRef.current ||
              !sameScope(scopeRef.current, service, sessionId)
            ) {
              void service.cancelQueuedEdit(sessionId, item.id).catch(() => undefined);
              return;
            }
            startingKeyRef.current = undefined;
            setEditing({ sessionId, item });
            recallRef.current(item.text);
          })
          .catch((error: unknown) => {
            clearStarting(token, startTokenRef, startingKeyRef);
            failed(error);
          });
      },
      onCommitEdit: (text, imageAttachmentPaths) => {
        const active = editingRef.current;
        if (
          active === null ||
          active.sessionId !== sessionId ||
          !items.some((item) => item.id === active.item.id)
        ) {
          return false;
        }
        void service
          .updateQueued(sessionId, active.item.id, text, imageAttachmentPaths)
          .then((receipt) => {
            if (accept(receipt)) {
              setEditing(null);
              return;
            }
            recallRef.current(text);
          })
          .catch((error: unknown) => {
            failed(error);
            recallRef.current(text);
          });
        return true;
      },
      onReorder: (ids) => {
        settle(service.reorderQueue(sessionId, ids));
      },
    };
  }, [service, noticeRef, queues, recallRef, sessionId, editingRef, scopeRef, editing]);
}
