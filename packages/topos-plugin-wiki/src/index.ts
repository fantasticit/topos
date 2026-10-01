/**
 * `@topos/plugin-wiki` —— 知识库：**工作区里一份由模型维护、由人阅读的 wiki**。
 *
 * ## 它做的事，用一句话与 RAG 划清界限
 *
 * RAG 在每次提问时**重新发现**知识；wiki 把知识**编译一次然后持续维护**。交叉引用
 * 已经在了，矛盾已经被标出来了，综述已经反映了读过的一切。
 *
 * ## 接线只发生在插件入口
 *
 * `src/plugin.ts` 经统一注册面一次声明工具、提示词、控制方法、隔离页面、应用动作与
 * 扩展槽。组合根只启动目录运行时并消费通用贡献表，不 import 本包，也不复制本包的
 * 标识、文案或开关。停用插件时，目录运行时会让这些贡献一起消失。
 *
 * ## 一条必须写在最前面的诚实话
 *
 * **这一版的整理（raw → gen）没有机器保证。** `ToolContext` 上没有任何模型客户端
 * （core 的 `tools/types.ts`），所以工具做不了整理——`wiki_organize` 只返回一份
 * 待整理清单，真正动手的是主模型，靠的是提示词节里的纪律。
 * 文档与工具描述里**不得声称"必被更新"**。
 */
export {
  WIKI_DIR,
  WIKI_ERROR_CODES,
  WIKI_GEN_DIR,
  WIKI_INDEX_FILE,
  WIKI_LOG_ACTIONS,
  WIKI_LOG_ENTRY_PREFIX,
  WIKI_LOG_FILE,
  WIKI_PLUGIN_ID,
  WIKI_RAW_DIR,
  WIKI_SCHEMA_FILE,
  WikiError,
  type WikiErrorCode,
  type WikiLogAction,
  type WikiPendingSource,
  type WikiSurvey,
} from './types.js';

export { DEFAULT_SCHEMA, wikiLayout, type WikiLayout } from './layout.js';

export { surveyWiki } from './survey.js';

export {
  WIKI_IMAGE_NOT_UNDERSTOOD_NOTE,
  WIKI_IMAGE_UNDERSTOOD_NOTE,
  WIKI_TOOL_NAMES,
  createWikiTools,
  wikiToolExtension,
} from './tools.js';

export {
  WIKI_IMAGE_UNDERSTANDING_SLOT,
  wikiImageUnderstandingAvailable,
  type WikiImageUnderstandingProvider,
} from './image-understanding-slot.js';

export { WIKI_PROMPT_FLAG, WIKI_PROMPT_ORDER, wikiPromptDir } from './prompts.js';

/** 斜杠命令声明；插件入口把它登记为标准 `app-action` 贡献。 */
export { WIKI_COMMANDS, WIKI_COMMAND_NAME, wikiCommandSource } from './commands.js';
