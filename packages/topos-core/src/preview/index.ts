/**
 * `src/preview/` —— 预览接缝（design D9）。
 *
 * 划分：
 *  - `types.ts`        词汇表：提供方、降级形态、降级原因；
 *  - `seam.ts`         调度：挑提供方、给按需取内容的口子、规范化产出；
 *  - `text-excerpt.ts` 核心自带的唯一提供方——取前若干行，不需要格式知识。
 *
 * **核心不认识任何具体格式。** 认识格式的东西一律由宿主实现 `PreviewProvider` 接进来，
 * 机检见 `test/preview/dependency-audit.test.ts`。
 */
export type {
  ArtifactPreview,
  PreviewBlobReader,
  PreviewDegradeReason,
  PreviewDescriptor,
  PreviewInput,
  PreviewOutcome,
  PreviewProvider,
  PreviewSubject,
} from './types.js';
export { PREVIEW_DEGRADE_REASONS } from './types.js';

export type { PreviewSeam, PreviewSeamOptions } from './seam.js';
export { createPreviewSeam } from './seam.js';

export type { TextExcerptOptions } from './text-excerpt.js';
export {
  DEFAULT_EXCERPT_CHARS,
  DEFAULT_EXCERPT_LINES,
  createTextExcerptProvider,
  excerptText,
  isTextualMediaType,
} from './text-excerpt.js';
