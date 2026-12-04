import type { BackgroundProcessSnapshot } from '@/features/conversation/model/activity/background-processes.js';
import { type QueueReceipt } from '@/features/conversation/model/queue/queue-types.js';
export interface ConversationService {
  readonly beginQueuedEdit: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly cancelQueuedEdit: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly promoteQueued: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly removeQueued: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly reorderQueue: (sessionId: string, ids: readonly string[]) => Promise<QueueReceipt>;
  readonly updateQueued: (
    sessionId: string,
    id: string,
    text: string,
    imageAttachmentPaths?: readonly string[],
  ) => Promise<QueueReceipt>;
  /**
   * 这条会话上的后台进程。**这一层只说「问得到什么」**，怎么问（哪条方法名、
   * 怎么过闸）归 `data/`——`application/` 按分层拿不到那一侧，也不该拿到。
   */
  readonly listBackgroundProcesses: (
    sessionId: string,
  ) => Promise<readonly BackgroundProcessSnapshot[]>;
  /** 停一条。**失败原样抛**：界面靠它决定摆不摆那条三段式的话。 */
  readonly stopBackgroundProcess: (sessionId: string, processId: string) => Promise<void>;
  readonly attach: (sessionId: string) => void;
}
