/**
 * `@topos/plugin-memory` —— 分级记忆：**四级作用域，零依赖**。
 *
 * 它此前是 `@topos/core` 的 `src/memory/` + `src/tools/memory-tools.ts` +
 * `src/composition/memory.ts` + `prompts/25-memory.md`，一共五处。外置之后 core 那边
 * 留下的只有**词汇表**：`MemoryInjectedEvent` 与 `MEMORY_SCOPES` 已经冻进 v1、
 * 已经写进历史会话日志，搬走它们等于改一次线上契约（协调裁决二）。
 * **一条实现、一条投影规则、一个装配标志都没留下**——`prompt-flags.ts` 里那一行、
 * `composition/tools.ts` 里那段装配、`composition/interceptors.ts` 里那个 `attach`，
 * 全都跟着走了。
 *
 * ## 两个模块各守一件事
 *
 * `store.ts` 管"存得进读得出、边界拦得住"（走 `DocStore`——只有可变的具名小文档才能
 * 让用户拿文本编辑器直接改，而那是 spec 的验收点），`search.ts` 是**纯函数**的
 * BM25/关键词检索（可解释：每条命中说得出为什么命中）。
 *
 * **长期记忆只由显式写入产生**：不做「每轮自动提取事实」——那是成本黑洞，
 * 写进去的内容不可预测、不可审计，错了会污染此后所有会话。
 *
 * ## 引它就等于装上了
 *
 * 投影规则与每步注入拦截器在 `register.ts` 里**以 import 副作用注册**（理由写在那边）。
 * 组合根还要做三件事，缺一件的后果都不报错：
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

import './register.js';
import { MEMORY_PLUGIN_ID } from './register.js';

export { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from './model-slots.js';

export {
  MEMORY_ERROR_CODES,
  MEMORY_NAMESPACE,
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  MemoryError,
  PERSISTENT_MEMORY_SCOPES,
  type MemoryErrorCode,
  type MemoryHit,
  type MemoryQuery,
  type MemoryRecord,
  type MemoryRecordV2,
  type MemoryRemoveMetadata,
  type MemoryRepository,
  type MemoryRevision,
  type MemoryRecallPolicy,
  type MemorySource,
  type MemoryScope,
  type MemorySearchResult,
  type MemoryStore,
  type PersistentMemoryScope,
} from './types.js';

export {
  DEFAULT_MEMORY_FILE,
  MEMORY_STORE_SCOPES,
  createMemoryStore,
  type EphemeralMemoryScope,
  type FourScopeMemoryStore,
  type MemoryDocStore,
  type MemoryStoreOptions,
  type ScopedMemoryRecord,
} from './store.js';

export {
  MEMORY_V2_MANIFEST,
  createMemoryRepository,
  type MemoryMutationCoordinator,
  type MemoryRepositoryDocStore,
  type MemoryRepositoryOptions,
} from './repository.js';

export {
  MEMORY_V2_TOOL_NAMES,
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
  type MemoryCandidateIndex,
  type MemoryCandidateIndexResult,
  type MemoryRecallCandidate,
  type MemoryRecallResult,
  type RecallMemoriesOptions,
  type ReciprocalRank,
  type MemoryRecordReference,
} from './recall.js';

export {
  MEMORY_PROPOSAL_OPERATIONS,
  MEMORY_PROPOSAL_STATUSES,
  createMemoryProposalRepository,
  type MemoryProposal,
  type MemoryProposalInput,
  type MemoryProposalOperation,
  type MemoryProposalRepository,
  type MemoryProposalRepositoryOptions,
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
  createMemoryOrganizer,
  MEMORY_ORGANIZER_ASSETS_DIR,
  MEMORY_ORGANIZER_PROMPT_FILE,
  type MemoryOrganizerModelOptions,
} from './organizer-model.js';

export {
  createEmbeddingProvider,
  createOrganizerCompletion,
  type MemoryModelPortOptions,
} from './model-ports.js';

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
  MEMORY_INJECTED_EVENT,
  MEMORY_RECALL_REASONS,
  memoryContextEvent,
  memoryInjectedEvent,
  projectMemoryContext,
  projectMemoryInjected,
  type MemoryContextBudget,
  type MemoryContextEvent,
  type MemoryContextPayload,
  type MemoryContextRecordRef,
  type MemoryRecallReason,
} from './events.js';

/**
 * 注入进上下文的那几条记忆在转录里的那条**扩展事件**（`topos-plugin-surface` D1 的 L0）。
 *
 * 与上面那条 `memory.injected` 是同一件事的两侧：那条是**会话事件**（持久事实、进
 * 模型历史、有投影规则），这条是**agent 事件**（跑完就散、只给人看）。转出线上类型
 * 是为了让宿主与用例断言得到它——「模型这一步多读到了什么」此前只有诊断面里的回放
 * 答得出来。
 */
export {
  MEMORY_CONTEXT_DISPLAY_EVENT,
  MEMORY_CONTEXT_DISPLAY_TYPE,
  MEMORY_INJECTED_DISPLAY_EVENT,
  MEMORY_INJECTED_DISPLAY_TYPE,
  memoryContextDisplayEvent,
  memoryInjectionDisplayEvent,
  memoryInjectionDisplayOf,
} from './display.js';

export {
  MEMORY_INJECTION_SCOPES,
  injectMemories,
  memoryInjectionHeader,
  memoryLineOf,
  renderMemoryInjection,
  visibleMemoryLines,
  type InjectMemoriesOptions,
  type MemoryInjectionPort,
  type MemoryInjectionResult,
  type MemoryInjectionSkipReason,
  type MemoryReadPort,
} from './inject.js';

export {
  MEMORY_SEARCH_MORE_NOTE,
  MEMORY_TOOL_NAMES,
  createMemoryTools,
  type MemoryToolName,
  type MemoryToolStore,
  type MemoryToolsOptions,
} from './tools.js';

export {
  MEMORY_CONFIG_KEY,
  MEMORY_INJECT_FAILED_CODE,
  MEMORY_PROMPT_FLAG,
  attachMemoryInjection,
  attachMemoryContext,
  createMemoryRepositoryFor,
  createMemoryStoreFor,
  type AttachMemoryContextOptions,
  memoryConfigOf,
  type MemoryConfig,
} from './runtime.js';

export { MEMORY_PLUGIN_ID, memoryToolExtension, uninstallMemory } from './register.js';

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
