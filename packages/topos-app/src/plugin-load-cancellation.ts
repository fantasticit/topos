/** 取消等待不等于取消已执行的模块；迟到的资源仍须释放。 */
export function awaitPluginLoad<T>(
  pending: Promise<T>,
  signal: AbortSignal,
  release?: (value: T) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(new Error('插件界面加载已取消。'));
    if (signal.aborted) {
      abort();
    } else {
      signal.addEventListener('abort', abort, { once: true });
    }
    void pending
      .then(
        (value) => {
          signal.removeEventListener('abort', abort);
          if (signal.aborted) {
            release?.(value);
          } else {
            resolve(value);
          }
        },
        (error: unknown) => {
          signal.removeEventListener('abort', abort);
          reject(error);
        },
      )
      .catch(() => {
        // 已取消资源的迟到清理失败不能产生未处理拒绝；当前装载结果仍为取消。
      });
  });
}
