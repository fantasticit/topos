/**
 * `src/prompt/` —— 分节式系统提示词（design §9）。
 *
 * 一句话概括职责边界：**正文在 md 文件里，源码只负责发现、装配与插值**。
 * 提示词一旦被内联进 TS，就再也不能热重载、不能被非工程师改、也无法按节归因，
 * 而这三件事恰恰是提示词工程的日常（机检见 `test/prompt/no-inline-prompt.test.ts`）。
 *
 * 四块拼在一起：
 * - `ports.ts`：文件读取与目录监听两个端口。**没有缺省实现**，生产实现在 `src/node/`。
 * - `section.ts`：节的类型、md/frontmatter 解析、order 区间与注册表。
 * - `override.ts`：可覆盖 id 的显式白名单（一份外来正文按名替换掉某一节）。
 * - `assemble.ts`：按 order 装配、算指纹、落成 `system.prompt` 会话事件。
 * - `watch.ts`：目录发现 + 缓存 + 热重载（注入 watcher 即启用）。
 */
export type { PromptChangeListener, PromptFileSystem, PromptWatcher } from './ports.js';

export type {
  OrderRange,
  PromptContext,
  PromptErrorCode,
  PromptRegistry,
  PromptRegistryOptions,
  PromptSection,
  SectionOrigin,
} from './section.js';
export {
  CORE_ORDER_RANGE,
  CORE_ORIGIN,
  PLUGIN_ORDER_RANGE,
  PromptError,
  SAFETY_SECTION_ORDER,
  assertOrderAllowed,
  assertUniqueIds,
  compareSections,
  createPromptRegistry,
  loadPromptSections,
  parsePromptSection,
  renderTemplate,
  sectionIdFromSource,
} from './section.js';

export type {
  AssembledPrompt,
  AssembledSection,
  RecordSystemPromptOptions,
  RecordSystemPromptResult,
} from './assemble.js';
export {
  assemblePrompt,
  promptHashOf,
  recordSystemPrompt,
  systemPromptEventOf,
} from './assemble.js';

export type { PromptSectionOverride } from './override.js';
export {
  OVERRIDABLE_SECTION_ORDERS,
  PERSONA_SECTION_ID,
  applySectionOverrides,
} from './override.js';

export type { PromptDirectory, PromptSource, PromptSourceOptions } from './watch.js';
export { createPromptSource } from './watch.js';
export type { PluginPromptIssue, SourceAssembledPrompt } from './plugin-isolation.js';
