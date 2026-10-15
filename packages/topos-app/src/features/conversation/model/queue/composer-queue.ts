import { type QueuedItem } from '@/platform/host/contracts/queued-item.js';

export interface ComposerQueueProps {
  readonly items: readonly QueuedItem[];
  /** 恢复空窗（S-APP-14）：此刻的 `items` 不作数，排队条位置画一行「正在恢复」占位。 */
  readonly restoring?: boolean | undefined;
  /** 立即执行：中止当前运行，优先处理这一项。 */
  readonly onPromote: (id: string) => void;
  readonly onRemove: (id: string) => void;
  /** 在主输入框编辑；原项仍留在队列中并受宿主保护。 */
  readonly onRecall: (item: QueuedItem) => void;
  /** 新的全量身份顺序。 */
  readonly onReorder: (ids: readonly string[]) => void;
}
