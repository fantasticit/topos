/**
 * **通用文件预览**：按媒体类型与文件名挑预览档、解码、画正文、逐行差异。
 *
 * 它不认识任何文件来源（硬切 C3b 从资料库页迁出）：转录的内嵌文件卡、工作区文件浏览器
 * 与文件页用的是同一份正文——用户在两处看同一个文件时不该看到两种东西。
 */
export { FilePreviewBody } from './ui/FilePreviewBody.js';
/** 供组合根向插件界面注入同一套代码预览，避免插件越过 feature 公开边界。 */
export { CodePreview } from './ui/CodePreview.js';
/** 逐行差异：算在 `model/text-diff.ts`（纯函数），画在这里。 */
export { DiffView } from './ui/DiffView.js';
export {
  bytesFromBase64,
  decodePreviewText,
  imageMediaTypeOf,
  previewModeOf,
  type PreviewMode,
  type RetrievedPayload,
} from './model/index.js';
/** 预览栏外框与「这份文件怎么了」浮层（硬切 C3c 从文件页迁出）。 */
export {
  FilePreviewPane,
  PendingFilePreview,
  formatFileTime,
  type FilePreviewMeta,
} from './ui/FilePreviewPane.js';
export { FileExplainOverlay, type FileExplanation } from './ui/FileExplainOverlay.js';
