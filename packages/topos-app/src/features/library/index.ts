/*
 * 浮层与「点开一行」住在自己的文件里，**不经 `AppLibrary.tsx` 转出**：对话页首屏就要
 * 它们，而整张表格页是按路由懒加载的（`WorkspaceRoutes.tsx`）。
 */
export {
  ExplainOverlay,
  PreviewOverlay,
  openLibraryRow,
} from '@/features/library/ui/LibraryOverlays.js';
export { type RetrievedPayload } from '@/features/library/model/library-preview.js';
export { LazyLibraryPane, preloadLibraryPage } from '@/features/library/ui/LazyLibraryPane.js';
/**
 * 「我的文件」那一片的预览正文**是全应用唯一一份**。
 *
 * 对话流里的内嵌文件卡（`InlineFilePreview.tsx`）用的就是它：用户在两处看同一个文件时
 * 不该看到两种东西，而"再写一份轻量的"是这类重复的标准开场白。
 */
export { LibraryPreviewBody } from '@/features/library/ui/LibraryPreviewBody.js';
/** 供组合根向插件界面注入同一套代码预览，避免插件越过 feature 公开边界。 */
export { CodePreview } from '@/features/library/ui/CodePreview.js';
export {
  bytesFromBase64,
  decodePreviewText,
  imageMediaTypeOf,
  previewModeOf,
  type PreviewMode,
} from '@/features/library/model/library-preview.js';
/** 逐行差异：算在 `model/text-diff.ts`（纯函数），画在这里。转录的内嵌卡与本页共用。 */
export { DiffView } from '@/features/library/ui/DiffView.js';
export { LibraryTruncationNotice } from '@/features/library/ui/LibraryTruncationNotice.js';
