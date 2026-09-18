import { record } from './shared.js';

/** 失败时保留诊断尾部，避免 EPIPE 等伴随错误盖过程序给出的真正原因。 */
export function failureDetail(
  error: string | undefined,
  diagnostics: string,
  fallback: string,
): string {
  const detail = diagnostics.trim();
  if (!error?.trim()) {
    return detail || fallback;
  }
  return detail && !error.includes(detail) ? `${error}\n${detail}` : error;
}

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
