/**
 * `@topos/document-render` —— 文档渲染共享库（design：`openspec/changes/topos-office-render`）。
 *
 * 定位同 `@topos/doctor`：**自己不具体化任何接缝**，进程执行、沙箱、配置存储都由调用方传入。
 * 格式知识（扩展名、`soffice` 这个名字）全在这里，插件一个都不写。**唯一的依赖方是
 * `@topos/plugin-document-render`**：平台包（core / host / cli / app 与插件公共 API）不依赖它。
 */
export { createSofficePdfConverter, DEFAULT_CONVERT_TIMEOUT_MS } from './converter.js';
export type { ConvertInput, SofficeConverter, SofficeConverterOptions } from './converter.js';
export { DocumentRenderError, type DocumentRenderErrorCode } from './errors.js';
export {
  documentKindOf,
  extensionOf,
  isPdfBytes,
  nameWithExtension,
  PDF_MEDIA_TYPE,
  type DocumentKind,
} from './formats.js';
export { locateSoffice } from './locate.js';
export type { LocateInput, LocateResult, LocateSource } from './locate.js';
export { decodePng, encodePng, pngThumbnail, resizeRaster, type RasterImage } from './png.js';
export {
  configuredSofficePath,
  createProcessDocumentRenderer,
  documentRenderCacheRoot,
  DOCUMENT_RENDER_CONFIG_KEY,
} from './process-renderer.js';
export type { ProcessRendererFacts, ProcessRendererOptions } from './process-renderer.js';
export { createPdfRasterizer, selectPages } from './rasterize.js';
export type { PdfRasterizer, RasterizedPage, RasterizeRequest } from './rasterize.js';
export {
  createDocumentRenderer,
  DEFAULT_LONG_EDGE,
  DEFAULT_STATUS_TTL_MS,
  MAX_LONG_EDGE,
} from './renderer.js';
export type {
  DocumentRenderer,
  DocumentRendererOptions,
  RenderedPage,
  RenderRequest,
  RenderResult,
  ToPdfInput,
} from './renderer.js';
export type { DocumentRenderStatus, DocumentRenderUnavailableReason } from './status.js';
export { MINIMUM_SOFFICE_VERSION, meetsMinimumVersion, parseSofficeVersion } from './version.js';
export type { SofficeVersion } from './version.js';
