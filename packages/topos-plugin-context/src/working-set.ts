/** 统一预算控制器：机械回收先行，后台摘要只准备、下一准备点才可能提交。 */
import { deriveMessages, createDisposer, type Disposer } from '@topos/core';
import {
  AGENT_PREPARE_CONTEXT,
  foldHistoricalUsers,
  foldHistoricalSegments,
  protectedSourceSeqs,
  estimateContextTokens,
  type HistoryFoldOptions,
  type ContextPreparationPayload,
} from '@topos/core/extension';
import type { AutoCompactionOptions } from './auto-compact.js';
import { boundSegmentDirectory } from './directory.js';
import { SummaryCandidates } from './summary-candidates.js';
export interface WorkingSetOptions extends AutoCompactionOptions {
  readonly summaryDeadlineMs?: number;
  readonly minUserCodeUnits?: number;
  readonly thresholdBase?: 'window' | 'history-budget';
}
async function costOf(options: WorkingSetOptions): Promise<number> {
  return estimateContextTokens(
    deriveMessages(
      options.log.sessionId,
      await options.log.records(),
      options.audience === undefined ? {} : { audience: options.audience },
    ).messages,
    options.includeReasoning,
  ).estimatedTokens;
}
async function prepare(
  options: WorkingSetOptions,
  candidates: SummaryCandidates,
  payload: ContextPreparationPayload,
): Promise<{ managed: boolean }> {
  if (options.signal?.aborted || !options.blobs || !payload.toolNames.includes('blob_read')) {
    return { managed: true };
  }
  const records = await options.log.records();
  const trigger = Math.min(
    payload.historyBudget,
    Math.floor(
      (options.thresholdBase === 'history-budget' ? payload.historyBudget : payload.windowTokens) *
        (options.threshold ?? 0.8),
    ),
  );
  const fold: HistoryFoldOptions = {
    log: options.log,
    blobs: options.blobs,
    budget: trigger,
    estimate: (messages) =>
      estimateContextTokens(messages, options.includeReasoning).estimatedTokens,
    audience: options.audience,
    signal: options.signal,
    protectedSources: protectedSourceSeqs(records, options.audience),
    minUserCodeUnits: options.minUserCodeUnits,
  };
  let changed = await boundSegmentDirectory(fold);
  let cost = await costOf(options);
  changed += await candidates.adopt(fold, payload, cost);
  cost = await costOf(options);
  if (cost > trigger || payload.retry) {
    changed += (await foldHistoricalSegments(fold)).committed;
    changed += (await foldHistoricalUsers(fold)).committed;
    cost = await costOf(options);
    // 阈值只控制提前整理；硬超限时仍尝试所有有净收益的机械折叠，避免旧会话首轮退化。
    if (cost > payload.historyBudget) {
      changed += (await foldHistoricalUsers({ ...fold, minUserCodeUnits: 0 })).committed;
      cost = await costOf(options);
    }
  }
  if (changed > 0) {
    options.onHistoryRewritten?.();
  }
  if (cost > trigger * 0.85) {
    await candidates.start(fold);
  }
  return { managed: true };
}
export function attachWorkingSet(options: WorkingSetOptions): Disposer {
  const threshold = options.threshold ?? 0.8;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    throw new RangeError('上下文阈值必须在0至1之间。');
  }
  const candidates = new SummaryCandidates(options);
  const stop = () => candidates.dispose();
  options.signal?.addEventListener('abort', stop, { once: true });
  const detach = options.bus.use(AGENT_PREPARE_CONTEXT, async (payload, next) => {
    if (payload.sessionId !== options.log.sessionId || payload.runId !== options.audience?.runId) {
      return next();
    }
    return prepare(options, candidates, payload);
  });
  return createDisposer(() => {
    stop();
    options.signal?.removeEventListener('abort', stop);
    detach();
  });
}
