/**
 * `@topos/plugin-document-render` —— 把工作区里的文档逐页渲染成图片（`render_document`）。
 *
 * 渲染器由本插件自己造（`renderer-source.ts`，事实取自平台已交给所有插件的 `ProcessContext`），
 * 实现在 `@topos/document-render`；本包负责按它的状态决定装不装工具、工具面的入参与回执、
 * 就绪自报与配置页。
 */
export {
  DOCUMENT_RENDER_CONFIG_KEY,
  documentRenderRunContribution,
  documentRenderToolExtension,
} from './runtime.js';
export { createRendererSource, processRendererOf } from './renderer-source.js';
export type { RendererFactory, RendererSource } from './renderer-source.js';
export {
  createRenderDocumentTool,
  formatRenderResult,
  MAX_PAGES_PER_CALL,
  RENDER_DOCUMENT_TOOL_NAME,
  type RenderAccess,
} from './tool.js';
export { parsePages } from './pages.js';

/** 本包的 id。 */
export const DOCUMENT_RENDER_PLUGIN_ID = '@topos/plugin-document-render';
