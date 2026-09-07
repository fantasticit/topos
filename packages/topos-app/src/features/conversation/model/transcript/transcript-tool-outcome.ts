import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/** 拒绝和取消是未执行的终态，不能以普通成功活动呈现。 */
export function toolOutcomeFields(event: Record<string, unknown>): Partial<GuiRow> {
  if (event.type !== 'tool.finished') {
    return {};
  }
  const status = event.status === 'error' ? 'failed' : event.status;
  if (status !== 'failed' && status !== 'rejected' && status !== 'cancelled') {
    return {};
  }
  const error = event.error;
  const reason =
    error !== null && typeof error === 'object' && 'message' in error ? error.message : undefined;
  return { status, ...(typeof reason === 'string' ? { reason } : {}) };
}
