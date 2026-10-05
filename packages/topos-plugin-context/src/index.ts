/**
 * `@topos/plugin-context` —— 上下文管理：溢出、压缩、临近提醒。
 *
 * 它此前是 `@topos/core` 的 `src/context/` + `src/tools/blob-read.ts` +
 * `prompts/36-context.md`。外置之后 core 那边留下的只有**词汇表**：
 * `CompactionSummaryEvent` / `CompactionStartedEvent` / `CompactionFinishedEvent`
 * 已经冻进 v1、已经写进历史会话日志，搬走它们等于改一次线上契约（协调裁决二）；
 * 协议事件 `context.pressure` 同理，留在 `protocol/`。
 * **一条实现、一条投影规则、一个 `attach` 都没留下。**
 *
 * ## 这一层的共同形态是「策略」
 *
 * 全部挂在拦截点上，主循环一行不改。挂不上去的东西不属于这里——那说明拦截点选错了，
 * 或者它压根不是上下文的事。
 *
 * ## 装配
 *
 * 公共入口只导出 API，不改写全局注册表。标准插件入口统一登记投影、拦截器、工具与提示词；
 * 手工组合根若不走 catalog，则要显式装配以下三件事：
 *
 *  1. `extensions: { [CONTEXT_CONFIG_KEY]: { limitTokens, mode, lifecycleId } }`
 *     —— 不给即整块不装（**这正是今天的行为**：没填上下文窗口就没有任何一条策略会说话）；
 *  2. `toolExtensions: [blobReadToolExtension()]` —— 不给即模型读不回被截断的内容；
 *  3. `promptDirs` 加上 `CONTEXT_PROMPTS_DIR`、`promptContext.flags` 里给
 *     `[CONTEXT_PROMPT_FLAG]: mode === 'auto'`。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SectionOrigin } from '@topos/core';

import { CONTEXT_PLUGIN_ID } from './register.js';

export {
  DEFAULT_TOOL_OUTPUT_LIMIT,
  SPILL_FAILED_NOTE,
  attachSpillPolicy,
  type SpillPolicyOptions,
} from './spill-policy.js';

export { estimateContextTokens, type EstimatableMessage, type TokenEstimate } from './estimate.js';

export {
  CONTEXT_LIMIT_ASSUMED_CODE,
  DEFAULT_PRESSURE_THRESHOLDS,
  PRESSURE_ESTIMATE_FAILED_CODE,
  attachContextPressure,
  type ContextLimitSource,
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

export { COMPACTION_SUMMARY_EVENT, projectCompactionSummary } from './events.js';

export {
  BLOB_END_NOTE,
  BLOB_MORE_NOTE,
  BLOB_READ_TOOL_NAME,
  createBlobReadTool,
  createSessionRecordedLocators,
  recordedSpillsOf,
  type BlobReadToolOptions,
  type RecordedLocatorSource,
  type RecordedLocators,
  type RecordedSpill,
} from './blob-read.js';

export {
  CONTEXT_CONFIG_KEY,
  CONTEXT_PROMPT_FLAG,
  SPILL_CONFIG_KEY,
  contextConfigOf,
  spillConfigOf,
  type ContextConfig,
  type SpillConfig,
} from './runtime.js';

export { CONTEXT_PLUGIN_ID, blobReadToolExtension } from './register.js';

export {
  ASSUMED_CONTEXT_WINDOW,
  CONTEXT_USAGE_METHODS,
  contextUsageControl,
  type ContextUsagePart,
  type ContextUsageResult,
} from './context-usage-control.js';

/**
 * 本包自带的提示词节所在目录（`70-context.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 *
 * order 是 **70**，落在 `PLUGIN_ORDER_RANGE = [50, 89]` 里。它此前是 36——在安全约束节
 * （40）**之前**。搬进插件区间的净效果只有一句话：能力指令整体移到安全约束节之后。
 */
export const CONTEXT_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`，因此这件事不能留给组合根自己拼**：缺省是核心来源，
 * 而核心来源允许的区间是 [0, 99]——一个宿主写 `{ dir: CONTEXT_PROMPTS_DIR }`
 * 而忘了 `origin`，本包的节就能插到安全约束节**之前**，且没有任何一处报错。
 * 形态与 `@topos/plugin-workflow` 的 `workflowPromptDir()` 一字不差。
 */
export function contextPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: CONTEXT_PROMPTS_DIR, origin: { kind: 'plugin', plugin: CONTEXT_PLUGIN_ID } };
}
