/**
 * `@topos/plugin-memory` —— 四级作用域、结构化修订、可审计上下文快照。
 *
 * **长期记忆只由显式写入产生**：不做「每轮自动提取事实」——那是成本黑洞，
 * 写进去的内容不可预测、不可审计，错了会污染此后所有会话。
 *
 * ## 装配
 *
 * 公共入口只导出 API，不改写全局注册表。标准插件入口统一登记投影、拦截器、工具与提示词；
 * 手工组合根若不走 catalog，则要显式装配以下三件事，缺一件的后果都不报错：
 *
 *  1. `extensions: { [MEMORY_CONFIG_KEY]: {} }` —— 不给即整块不装；
 *  2. `toolExtensions: [memoryToolExtension()]` —— 不给即模型写不进也查不到；
 *  3. `promptDirs` 加上 `MEMORY_PROMPTS_DIR`、`promptContext.flags` 里给
 *     `[MEMORY_PROMPT_FLAG]: true` —— 不给即提示词里从头到尾没提过"你有记忆"，
 *     而实测的后果是模型转头用 `Write` 把该记住的事写进了工作区的一个文件。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SectionOrigin } from '@topos/core';

import { MEMORY_PLUGIN_ID } from './register.js';

export {
  MEMORY_EMBEDDING_MODEL_SLOT,
  MEMORY_ORGANIZER_MODEL_SLOT,
  MEMORY_RERANK_MODEL_SLOT,
} from './model-slots.js';

export {
  MEMORY_ERROR_CODES,
  MEMORY_NAMESPACE,
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  MemoryError,
  PERSISTENT_MEMORY_SCOPES,
  type MemoryErrorCode,
  type MemoryHit,
  type MemoryHistoryScan,
  type MemoryQuery,
  type MemoryRecord,
  type MemoryRemoveMetadata,
  type MemoryRepository,
  type MemoryRevision,
  type MemoryRecallPolicy,
  type MemorySource,
  type MemoryScope,
  type MemorySearchResult,
  type PersistentMemoryScope,
} from './types.js';

export {
  MEMORY_MANIFEST,
  createMemoryRepository,
  type MemoryMutationCoordinator,
  type MemoryRepositoryDocStore,
  type MemoryRepositoryOptions,
} from './repository.js';

export { MAX_MEMORY_ID_BYTES } from './storage-key.js';
export { MAX_MEMORY_PROPOSAL_ID_BYTES } from './proposal-validation.js';

export {
  MEMORY_TOOL_PROPOSAL_VERSION,
  MEMORY_TOOL_NAMES,
  createMemoryRepositoryTools,
  type MemoryRepositoryToolsOptions,
} from './repository-tools.js';

export {
  createEmbeddingVectorCache,
  memoryContextBudget,
  recallMemories,
  reciprocalRankFusion,
  type EmbeddingProvider,
  type EmbeddingVectorCache,
  type MemoryRecallCandidate,
  type MemoryRecallResult,
  type RecallMemoriesOptions,
  type ReciprocalRank,
} from './recall.js';

export {
  DEFAULT_MEMORY_EMBEDDING_CACHE_SCOPES,
  createMemoryEmbeddingCachePool,
  memoryEmbeddingConfigFor,
  type MemoryEmbeddingCacheConfig,
  type MemoryEmbeddingCachePool,
  type MemoryEmbeddingCachePoolOptions,
} from './embedding-cache-pool.js';

export {
  MEMORY_PROPOSAL_OPERATIONS,
  MEMORY_PROPOSAL_STATUSES,
  createMemoryProposalRepository,
  type MemoryProposal,
  type MemoryProposalInput,
  type MemoryProposalOperation,
  type MemoryProposalRepository,
  type MemoryProposalRepositoryOptions,
  type MemoryProposalProblem,
  type MemoryProposalScan,
  type MemoryProposalSource,
  type MemoryProposalStatus,
  type MemoryProposalSuggestion,
  type MemoryProposalTarget,
} from './proposals.js';

export {
  MEMORY_ORGANIZER_PROMPT_VERSION,
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  attachMemoryOrganizer,
  type AttachMemoryOrganizerOptions,
  type MemoryOrganizer,
  type MemoryOrganizerInput,
  type MemoryProposalScheduler,
} from './organizer.js';

export {
  createMemoryProposalWorkRuntime,
  type MemoryProposalWorkOptions,
  type MemoryProposalWorkRuntime,
} from './work-executor.js';

export {
  createMemoryProposalExecutionPool,
  type MemoryProposalExecutionPool,
} from './proposal-execution-pool.js';

export {
  memoryProposalWorkExecutorProvider,
  withMemoryProposalRecovery,
} from './proposal-work-provider.js';

export {
  createMemoryOrganizer,
  MEMORY_ORGANIZER_ASSETS_DIR,
  MEMORY_ORGANIZER_PROMPT_FILE,
  type MemoryOrganizerModelOptions,
} from './organizer-model.js';

export {
  BM25_B,
  BM25_K1,
  DEFAULT_MEMORY_SEARCH_LIMIT,
  searchMemory,
  tokenizeMemoryText,
} from './search.js';

export {
  MEMORY_CONTEXT_EVENT,
  MEMORY_CONTEXT_SLOT,
  MEMORY_RECALL_REASONS,
  memoryContextEvent,
  memoryContextReplayEntry,
  projectMemoryContext,
  type MemoryContextBudget,
  type MemoryContextRetrieval,
  type MemoryContextEvent,
  type MemoryContextPayload,
  type MemoryContextRecordRef,
  type MemoryRecallReason,
} from './events.js';

export {
  MEMORY_CONTEXT_DISPLAY_EVENT,
  MEMORY_CONTEXT_DISPLAY_TYPE,
  memoryContextDisplayEvent,
} from './display.js';

export {
  MEMORY_CONFIG_KEY,
  MEMORY_PROMPT_FLAG,
  attachMemoryContext,
  createMemoryRepositoryFor,
  type AttachMemoryContextOptions,
  memoryConfigOf,
  type MemoryConfig,
} from './runtime.js';

export { MEMORY_PLUGIN_ID, memoryToolExtension } from './register.js';

/**
 * 本包自带的提示词节所在目录（`52-memory.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 *
 * order 是 **52**，落在 `PLUGIN_ORDER_RANGE = [50, 89]` 里。它此前是 25——在安全约束节
 * （40）**之前**。搬进插件区间的净效果只有一句话：能力指令整体移到安全约束节之后。
 */
export const MEMORY_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`，因此这件事不能留给组合根自己拼**：缺省是核心来源，
 * 而核心来源允许的区间是 [0, 99]——也就是说，一个宿主写 `{ dir: MEMORY_PROMPTS_DIR }`
 * 而忘了 `origin`，本包一节声称 `order: 10` 的提示词会被照单收下，插到安全约束节
 * **之前**，且没有任何一处报错。区间约束不是"多写一个字段"，那一行就是那道闸本身。
 *
 * 形态与 `@topos/plugin-workflow` 的 `workflowPromptDir()` 一字不差：两个组合根
 * 各接三个插件，让它们各拼三遍 origin 就是六次犯同一个错的机会。
 */
export function memoryPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: MEMORY_PROMPTS_DIR, origin: { kind: 'plugin', plugin: MEMORY_PLUGIN_ID } };
}

export type { MemoryReranker } from './rerank.js';

export {
  instanceMemoryControl,
  MEMORY_INSTANCE_METHODS,
  MEMORY_INSTANCE_CONFIG_KEY,
  instanceMemoryForSession,
  createInstanceMemoryRepository,
  type MemoryInstanceScope,
  type MemoryInstanceBinding,
} from './instance-memory.js';
