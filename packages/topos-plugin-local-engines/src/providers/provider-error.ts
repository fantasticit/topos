import { record } from './shared.js';
import type { FailureCause } from '../failure-cause.js';

/**
 * 程序在错误里报出的登录失效：Codex 的 `codexErrorInfo === 'unauthorized'`（协议 `TurnError`），
 * Claude Code 消息顶层的 `error === 'authentication_failed'`（SDK `SDKAssistantMessageError`）。
 * 其余枚举值（额度、限流等）不映射成登录失效，保持缺席。
 */
export function signedOutCause(value: unknown): FailureCause | undefined {
  const row = record(value);
  return row.codexErrorInfo === 'unauthorized' || row.error === 'authentication_failed'
    ? 'signed-out'
    : undefined;
}

/**
 * Codex 报出的错误类别：登录失效之外，只认账号用量上限 `usageLimitExceeded`（协议 `CodexErrorInfo`）；
 * 瞬时限流 `rateLimitExceeded` 不算。Claude 的用量上限另由拒绝事件判（`claude-events.ts`）。
 */
export function codexErrorCause(value: unknown): FailureCause | undefined {
  return (
    signedOutCause(value) ??
    (record(value).codexErrorInfo === 'usageLimitExceeded' ? 'usage-limit' : undefined)
  );
}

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
