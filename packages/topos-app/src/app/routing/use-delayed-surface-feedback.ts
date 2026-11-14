import {
  WAIT_FEEDBACK_DELAY_MS,
  useWaitIndicator,
} from '@topos/ui/shared/ui/use-wait-indicator.js';

/** 已经就绪的内容不被占位挡住；嵌入方可选择由自己负责等待反馈。 */
export function useDelayedSurfaceFeedback(ready: boolean, delayed: boolean): boolean {
  const visible = useWaitIndicator(!ready && delayed, WAIT_FEEDBACK_DELAY_MS, 0);
  return !ready && (!delayed || visible);
}
