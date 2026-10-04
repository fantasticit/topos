/** 一个组合根在退出当前作用域时必须尝试完成的独立清理动作。 */
export type CleanupTask = () => void | PromiseLike<void>;

export interface SettleCleanupOptions {
  readonly message: string;
  /** 正文失败；存在时必须优先于随后发生的清理失败。 */
  readonly primary?: unknown;
}

/**
 * 按声明顺序尝试全部清理；失败时保留正文错误，并聚合每一条清理错误。
 *
 * 顺序是生命周期契约的一部分，不能用并发 `Promise.allSettled`：下层资源必须先于
 * 它所引用的上层资源释放。这里的 “settle” 指每一项都得到结局，而不是并发执行。
 */
export async function settleCleanup(
  tasks: readonly CleanupTask[],
  options: SettleCleanupOptions,
): Promise<void> {
  const hasPrimary = Object.prototype.hasOwnProperty.call(options, 'primary');
  const errors: unknown[] = hasPrimary ? [options.primary] : [];
  for (const task of tasks) {
    try {
      await task();
    } catch (error) {
      errors.push(error);
    }
  }
  if (hasPrimary && errors.length === 1) {
    throw options.primary;
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, options.message, { cause: errors[0] });
  }
}
