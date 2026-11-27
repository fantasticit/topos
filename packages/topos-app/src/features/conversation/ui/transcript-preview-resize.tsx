import { usePaneResize, type PaneResize } from '@/shared/ui/use-pane-resize.js';

import styles from '@/shared/ui/layout.module.css';

/** 预览再窄就读不成一份文档。与既有的 `minmax(360px, 1fr)` 同一个数，不另立。 */
const PREVIEW_WIDTH_MIN = 360;
/** 上限给得宽：真正的天花板是「对话列至少留 420px」，那由可用宽度现算。 */
const PREVIEW_WIDTH_MAX = 1400;
/** 对话列再窄，气泡会被挤成一列竖字，输入框那条工具栏也开始换行。 */
const CONVERSATION_WIDTH_MIN = 420;

/**
 * 对话区与预览区之间那根分隔条。
 *
 * **缺省不给像素值**：没拖过时列宽仍归样式表管（一半对一半），这次改动不该顺手把缺省
 * 布局也换掉；第一次拖动时以预览列此刻的实际宽度为起点。
 *
 * 手势、键盘与夹紧都在 `usePaneResize` 里——文件页那根用的是同一份。
 */
export function useTranscriptPreviewResize(
  resetRevision = 0,
  onCommit?: (width: number, available: number) => void,
): PaneResize {
  return usePaneResize({
    variable: '--transcript-preview-width',
    className: styles.previewResizeHandle ?? '',
    label: '调整预览宽度',
    hook: 'data-transcript-preview-resize',
    min: PREVIEW_WIDTH_MIN,
    max: PREVIEW_WIDTH_MAX,
    otherMin: CONVERSATION_WIDTH_MIN,
    resetRevision,
    onCommit,
  });
}
