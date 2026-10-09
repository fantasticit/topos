/** 通用文件预览的纯数据那一半：模型层只许引这一份，不许经 feature 门面带进界面组件。 */
export {
  bytesFromBase64,
  decodePreviewText,
  imageMediaTypeOf,
  previewModeOf,
  type PreviewMode,
  type RetrievedPayload,
} from '@/features/file-preview/model/file-preview.js';
export type { FileExplanation } from '@/features/file-preview/model/file-explanation.js';
