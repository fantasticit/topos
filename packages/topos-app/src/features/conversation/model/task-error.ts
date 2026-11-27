import type { TaskCall } from './history-actions.js';
import { t } from '@/shared/i18n/locale.js';
/** 本地校验由本界面拥有的安全说明；系统异常不直接显示。 */
export class TaskUiError extends Error {}
export async function describeTaskFailure(call: TaskCall, cause: unknown): Promise<string> {
  if (cause instanceof TaskUiError) {
    return cause.message;
  }
  const error = cause as { code?: unknown; data?: { code?: unknown } } | null;
  const candidate = error?.data?.code ?? error?.code;
  const code =
    typeof candidate === 'string' && /^[A-Z][A-Z0-9_]{0,95}$/u.test(candidate)
      ? candidate
      : 'UNEXPECTED';
  try {
    const value = (await call('locale.error.describe', { code })) as {
      title?: unknown;
      reason?: unknown;
      nextAction?: unknown;
    };
    if (
      [value.title, value.reason, value.nextAction].every(
        (item) => typeof item === 'string' && item.length <= 2000,
      )
    ) {
      return `${value.title} ${value.reason} ${value.nextAction}`;
    }
  } catch {
    /* 离线时使用随应用交付的安全说明。 */
  }
  return t('本次操作未完成，请保留当前输入后重试。');
}
