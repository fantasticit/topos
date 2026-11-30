/** 候选只由下一准备点采用，失败与连续回满最多尝试两次。 */
import { deriveMessages } from '@topos/core';
import {
  legacyViewBarrierOf,
  viewAudienceForSources,
  segmentGroups,
  commitViewEdits,
  ViewCommitError,
  type HistoryFoldOptions,
  type ContextPreparationPayload,
  type ViewEdit,
} from '@topos/core/extension';
import type { WorkingSetOptions } from './working-set.js';
import { prepareRawSummary } from './raw-summary.js';
interface Candidate {
  readonly key: string;
  readonly legacyBarrier: number;
  readonly controller: AbortController;
  promise: Promise<void>;
  edit?: Extract<ViewEdit, { kind: 'segment' }> | undefined;
  settled: boolean;
}
/** 同步等待仅发生在不安全时；截止计时器在完成或取消后清理。 */
async function waitBounded(candidate: Candidate, ms: number, signal?: AbortSignal): Promise<void> {
  if (candidate.settled || signal?.aborted) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let aborted: (() => void) | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
    aborted = () => resolve();
    signal?.addEventListener('abort', aborted, { once: true });
  });
  try {
    await Promise.race([candidate.promise, deadline]);
  } finally {
    clearTimeout(timer);
    if (aborted) {
      signal?.removeEventListener('abort', aborted);
    }
  }
  if (!candidate.settled) {
    candidate.controller.abort();
  }
}

export class SummaryCandidates {
  private current: Candidate | undefined;
  private readonly attempted = new Set<string>();
  private disposed = false;
  constructor(private readonly options: WorkingSetOptions) {}
  dispose(): void {
    this.disposed = true;
    this.current?.controller.abort();
  }
  private report(outcome: string): void {
    try {
      this.options.telemetry?.({ 'topos.context.outcome': outcome });
    } catch {
      /* 观察失败不改变控制流程。 */
    }
  }
  async start(fold: HistoryFoldOptions): Promise<void> {
    const options = this.options;
    if (this.current || this.disposed || options.signal?.aborted || this.attempted.size >= 2) {
      return;
    }
    const records = await options.log.records();
    const history = deriveMessages(
      options.log.sessionId,
      records,
      options.audience === undefined ? {} : { audience: options.audience },
    );
    const sources = segmentGroups(fold, records, history).find((group) =>
      group.some((ref) =>
        history.messages.some(
          (message) =>
            message.origin.seq === ref.seq && message.origin.sourceType !== 'session.view-commit',
        ),
      ),
    );
    if (!sources) {
      return;
    }
    const key = sources.map((ref) => `${ref.seq}:${ref.digest}`).join('|');
    if (this.attempted.has(key)) {
      return;
    }
    this.attempted.add(key);
    const controller = new AbortController();
    const item: Candidate = {
      key,
      legacyBarrier: legacyViewBarrierOf(
        records,
        options.audience === undefined ? {} : { audience: options.audience },
      ),
      controller,
      promise: Promise.resolve(),
      settled: false,
    };
    item.promise = prepareRawSummary({
      records,
      sources,
      audience: options.audience,
      blobs: fold.blobs,
      llm: options.llm,
      model: options.model,
      inputBudget: Math.floor(options.limitTokens * 0.6),
      thinking: options.thinking,
      signal: controller.signal,
    })
      .then((edit) => {
        item.edit = edit;
      })
      .catch(() => {
        this.report('candidate.failed');
      })
      .finally(() => {
        item.settled = true;
        this.report('candidate.ready');
      });
    this.current = item;
  }
  async adopt(
    fold: HistoryFoldOptions,
    payload: ContextPreparationPayload,
    cost: number,
  ): Promise<number> {
    const options = this.options;
    const item = this.current;
    if (!item) {
      return 0;
    }
    if (cost > payload.historyBudget) {
      await waitBounded(item, Math.min(options.summaryDeadlineMs ?? 1500, 5000), options.signal);
    }
    if (cost <= fold.budget || !item.settled) {
      return 0;
    }
    this.current = undefined;
    const records = await options.log.records();
    const barrier = legacyViewBarrierOf(
      records,
      options.audience === undefined ? {} : { audience: options.audience },
    );
    if (
      !item.edit ||
      item.controller.signal.aborted ||
      this.disposed ||
      barrier !== item.legacyBarrier
    ) {
      return 0;
    }
    try {
      return (
        await commitViewEdits(
          fold,
          records,
          [item.edit],
          viewAudienceForSources(records, item.edit.sources, options.audience),
        )
      ).committed;
    } catch (error) {
      if (error instanceof ViewCommitError) {
        return 0;
      }
      throw error;
    }
  }
}
