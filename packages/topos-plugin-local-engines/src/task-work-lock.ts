const locks = new Map<string, Promise<void>>();

/** 按稳定工作项标识串行，不随发布/恢复包装改变；异常后也释放占位。 */
export async function withWorkLock<T>(key: string, action: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(action);
  const completion = current.then(
    () => undefined,
    () => undefined,
  );
  locks.set(key, completion);
  try {
    return await current;
  } finally {
    if (locks.get(key) === completion) {
      locks.delete(key);
    }
  }
}
