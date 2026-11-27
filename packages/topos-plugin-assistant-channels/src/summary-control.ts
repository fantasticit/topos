import type { createSummaryService } from './summary-policy.js';
export const SUMMARY_CONTROL_METHODS = [
  'connector.summary.list',
  'connector.summary.save',
  'connector.summary.remove',
] as const;
export async function handleSummaryControl(
  service: ReturnType<typeof createSummaryService>,
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted();
  if (method === 'connector.summary.list') {
    return service.list();
  }
  if (method === 'connector.summary.save') {
    return service.save(params, signal);
  }
  if (method === 'connector.summary.remove') {
    return service.remove(params, signal);
  }
  throw new Error('无法识别摘要设置操作。');
}
