/**
 * 上下文管理（P4 `topos-context`）：溢出、压缩、临近提醒。
 *
 * 这一层的共同形态是**策略**：全部挂在 P3 留好的拦截点上，主循环一行不改。
 * 挂不上去的东西不属于这里——那说明拦截点选错了，或者它压根不是上下文的事。
 */
export {
  DEFAULT_TOOL_OUTPUT_LIMIT,
  SPILL_FAILED_NOTE,
  attachSpillPolicy,
  type SpillPolicyOptions,
} from './spill-policy.js';

export {
  estimateContextTokens,
  type BlobSizeQuery,
  type DeclaredBlobBytes,
  type EstimatableMessage,
  type EstimateOptions,
  type TokenEstimate,
} from './estimate.js';

export {
  DEFAULT_PRESSURE_THRESHOLDS,
  PRESSURE_ESTIMATE_FAILED_CODE,
  attachContextPressure,
  type ContextPressureOptions,
  type PressureHistorySource,
} from './pressure.js';

export { resolveMaskBoundary } from './boundary.js';

export {
  DEFAULT_REAP_REASON,
  reapOrphanCompactions,
  scanCompactionLocks,
  type OpenCompaction,
  type ReapOrphansInput,
} from './lock.js';

export {
  COMPACTION_SUMMARY_PREFIX,
  CONTEXT_TELEMETRY_KEYS,
  DEFAULT_COMPACTION_INSTRUCTION,
  compactSession,
  type CompactSessionOptions,
  type CompactionFailureCode,
  type CompactionRejectionCode,
  type CompactionResult,
  type ContextTelemetrySink,
} from './compact.js';

export {
  AUTO_COMPACT_FAILED_CODE,
  AUTO_COMPACT_NOTHING_CODE,
  DEFAULT_AUTO_COMPACT_THRESHOLD,
  DEFAULT_KEEP_RECENT_EVENTS,
  attachAutoCompaction,
  type AutoCompactionOptions,
} from './auto-compact.js';
