/**
 * 两个引擎的额度读取共用的节流策略（`p2-plan.md` §3.5「刷新策略」）：内部节流，不是产品承诺。
 */

/** 同一来源两次主动读取的最小间隔（用户裁决「≥60 秒」）；更新通知与限流事件不受它约束。 */
export const QUOTA_MIN_INTERVAL_MS = 60_000;
/** 单次读取的上限：程序不回应答时不让平台的询问一直挂着。 */
const READ_TIMEOUT_MS = 30_000;

export function withReadTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('额度读取超时。')), READ_TIMEOUT_MS);
    timer.unref?.();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
