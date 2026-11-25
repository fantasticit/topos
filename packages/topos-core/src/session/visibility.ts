import { deriveMessages, type ModelHistory } from './derive.js';
import type { SourceRef, SourceVisibility } from './view-types.js';

/** 与最终请求使用同一投影索引，部分回读和摘要不等于完整原文在场。 */
export function visibilityOf(source: SourceRef, history: ModelHistory): SourceVisibility {
  const state = history.sourceVisibility?.get(source.seq);
  if (state?.digest === source.digest) {
    return state;
  }
  return {
    digest: source.digest,
    representation: state === undefined ? 'hidden' : 'superseded',
    viewSeq: history.viewSeq ?? 0,
  };
}

export function isFullyVisible(state: SourceVisibility): boolean {
  return state.representation === 'original' || state.representation === 'equivalent';
}

/** 旧的窄日志端口可省略身份；有效提交的自有身份提供确定的回放上下文。 */
export function sourceHistoryOf(
  records: readonly import('../store/types.js').StoredRecord<import('./types.js').SessionEvent>[],
  options: {
    readonly sessionId?: string | undefined;
    readonly audience?: Readonly<Record<string, string>> | undefined;
  } = {},
): ModelHistory {
  let inferred = 'source-visibility';
  for (const { seq, value } of records) {
    if (value.type === 'session.started') {
      inferred = value.sessionId;
    }
    if (value.type === 'session.view-commit' && value.baseThroughSeq === seq - 1) {
      inferred = value.sourceSessionId;
    }
  }
  return deriveMessages(
    options.sessionId ?? inferred,
    records,
    options.audience === undefined ? {} : { audience: options.audience },
  );
}
