import { record } from './shared.js';

/** 保留具体原因；原始 Provider 事件另外完整记录，避免把嵌套 JSON 当作界面消息。 */
export function providerErrorText(value: unknown, depth = 0): string {
  if (depth >= 8) {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  if (typeof value === 'string') {
    try {
      return providerErrorText(JSON.parse(value), depth + 1);
    } catch {
      return value;
    }
  }
  const detail = record(value);
  for (const key of ['error', 'message', 'detail']) {
    if (detail[key] !== undefined && detail[key] !== null) {
      return providerErrorText(detail[key], depth + 1);
    }
  }
  return JSON.stringify(value) ?? String(value);
}
