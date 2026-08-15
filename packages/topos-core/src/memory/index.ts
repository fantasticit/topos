/**
 * 分级记忆（P8 `topos-memory-plugins` §1–2）：**四级作用域，零依赖**。
 *
 * 两个模块各守一件事：`store.ts` 管"存得进读得出、边界拦得住"（走 `DocStore`——
 * 只有可变的具名小文档才能让用户拿文本编辑器直接改，而那是 spec 的验收点），
 * `search.ts` 是**纯函数**的 BM25/关键词检索（可解释：每条命中说得出为什么命中）。
 *
 * **长期记忆只由显式写入产生**：不做「每轮自动提取事实」——那是成本黑洞，
 * 写进去的内容不可预测、不可审计，错了会污染此后所有会话。
 */
export {
  MEMORY_ERROR_CODES,
  MemoryError,
  PERSISTENT_MEMORY_SCOPES,
  type MemoryErrorCode,
  type MemoryHit,
  type MemoryQuery,
  type MemoryRecord,
  type MemoryScope,
  type MemorySearchResult,
  type MemoryStore,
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
  BM25_B,
  BM25_K1,
  DEFAULT_MEMORY_SEARCH_LIMIT,
  searchMemory,
  tokenizeMemoryText,
} from './search.js';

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
