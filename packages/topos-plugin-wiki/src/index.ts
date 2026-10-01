/**
 * `@topos/plugin-wiki` —— 知识库：**工作区里一份由模型维护、由人阅读的 wiki**。
 *
 * ## 它做的事，用一句话与 RAG 划清界限
 *
 * RAG 在每次提问时**重新发现**知识；wiki 把知识**编译一次然后持续维护**。交叉引用
 * 已经在了，矛盾已经被标出来了，综述已经反映了读过的一切。
 *
 * ## 本包不注册任何进程级的东西
 *
 * 因此**没有 `register.ts`**（与 `@topos/plugin-skill` 同形态）：不发模型可见事件、
 * 不挂拦截器、不登记工作项执行体。引它只是为了拿到下面这几个函数。
 *
 * ## 组合根要做的五件事
 *
 *  1. `extensions[WIKI_NAMESPACE]` —— **不给即整块不装**；
 *  2. `toolExtensions` 加上 `wikiToolExtension(config)`；
 *  3. `promptDirs` 加上 `wikiPromptDir()`；
 *  4. `promptContext.flags` 并进 **`wikiPromptFlags({ extensions })`**——注意它吃的是
 *     **装配配置口袋那一层**（`{ extensions }`），不是 `WikiConfig`。
 *
 *     **这句话此前写成了 `wikiPromptFlags(config)`，那是一个静默失败的配方**：
 *     把 `WikiConfig` 传进去**类型能过**（`extensions` 是可选属性），但标志恒假
 *     ——目录在、工具在、那一节永远不渲染，而没有任何一处会报错。装配这一步真
 *     踩过一次，是接线的人读代码才发现的。
 *  5. `topos-app` 的 `capability-commands.ts` 的 `LABELS` 加一格「知识库」——
 *     **不加则界面上直接显示裸英文 `wiki`**（兜底是 `LABELS[id] ?? id`），
 *     违反 `rules/user-facing-copy.md`。
 *
 * 第 2 与第 4 条**必须同进同出**；第 4 条漏了更坏——那一节要么因 `UNKNOWN_FLAG`
 * 打死整次装配，要么无条件注入且关不掉。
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
  WIKI_NAMESPACE,
  WIKI_PLUGIN_ID,
  WIKI_RAW_DIR,
  WIKI_SCHEMA_FILE,
  WikiError,
  type WikiConfig,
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

export { WIKI_PROMPT_ORDER, wikiPromptDir, wikiPromptFlags } from './prompts.js';

/*
 * 第五件：**斜杠命令的声明**（`/wiki <资料或想法>`）。
 *
 * 组合根把 `wikiCommandSource()` 并进喂给 `resolvePluginCommands` 的 `sources` 里，
 * 与三方插件贡献的那些并排（命令行在 `commands/repl-session.ts`，桌面端在
 * `plugin-command-rpc.ts`）。**漏接的现象是没有现象**：用户敲 `/wiki 某段话`，
 * 那一行会被当成"未注册的斜杠输入"原样发给模型——命令行照发不误、桌面端还会把它
 * 画成一枚名叫 `wiki` 的技能芯片，而没有任何一处报错。
 */
export { WIKI_COMMANDS, WIKI_COMMAND_NAME, wikiCommandSource } from './commands.js';
