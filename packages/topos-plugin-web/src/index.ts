/**
 * `@topos/plugin-web` —— 网页搜索（`web_search`）与网页抓取（`web_fetch`）。
 *
 * 分层照报告 §3 的做法：工具层只管参数、合并、渲染与限额；搜索由可替换的服务商完成
 * （第一个是 DeepSeek 原生搜索，凭据来自绑定到 `topos.web.search` 槽的模型档案）；抓取是
 * 本地 HTTP 加公网校验与代理选路。设计与裁决见
 * `openspec/changes/topos-prompt-hygiene-and-web-access` design §三。
 *
 * 组合根只装载插件目录，不引本包实现；入口在 `plugin.ts`。
 */
export {
  WEB_ERROR_CODES,
  WEB_FETCH_TOOL_NAME,
  WEB_NAMESPACE,
  WEB_PLUGIN_ID,
  WEB_SEARCH_TOOL_NAME,
  WebError,
  type WebErrorCode,
  type WebSearchProvider,
  type WebSearchResult,
  type WebSource,
} from './types.js';
export { WEB_FETCH_EVENT, WEB_SEARCH_EVENT, WEB_SEARCH_REQUEST_EVENT } from './events.js';
export { WEB_SEARCH_MODEL_SLOT, SEARCH_PROVIDERS, webToolExtension } from './runtime.js';
export { WEB_READINESS_METHOD, WEB_SEARCH_UNSUPPORTED_CHANNEL } from './readiness.js';
export { createFetchTool } from './fetch-tool.js';
export { createSearchTool } from './search-tool.js';
