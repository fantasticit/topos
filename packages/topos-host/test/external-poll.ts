import { expect, type ExpectPollOptions } from 'vitest';

/** 外部宿主集成用例涉及磁盘和进程；等待条件成立即返回，不把默认1秒作为性能要求。 */
export function pollExternal<T>(actual: () => T, options: ExpectPollOptions = {}) {
  return expect.poll(actual, { timeout: 10_000, ...options });
}
