const locks = new Map<string, Promise<void>>();

/** 按稳定工作项标识串行，不随发布/恢复包装改变；异常后也释放占位。 */
export async function withWorkLock(key: string, action: () => Promise<void>): Promise<void> {
  const previous = locks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(action);
  locks.set(key, current);
  try {
    await current;
  } finally {
    if (locks.get(key) === current) {
      locks.delete(key);
    }
  }
}
