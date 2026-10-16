/**
 * `@topos/plugin-document-render` —— 把工作区里的文档逐页渲染成图片（`render_document`）。
 *
 * 渲染本身是平台资源 `DocumentRenderAccess`（组合根用 `@topos/document-render` 具体化）；
 * 本包只负责申请它、按它的状态决定装不装工具、以及工具面的入参与回执。
 */
export {
  DOCUMENT_RENDER_CONFIG_KEY,
  documentRenderRunContribution,
  documentRenderToolExtension,
} from './runtime.js';
export {
  createRenderDocumentTool,
  formatRenderResult,
  MAX_PAGES_PER_CALL,
  RENDER_DOCUMENT_TOOL_NAME,
} from './tool.js';
export { parsePages } from './pages.js';

/** 本包的 id。 */
export const DOCUMENT_RENDER_PLUGIN_ID = '@topos/plugin-document-render';
