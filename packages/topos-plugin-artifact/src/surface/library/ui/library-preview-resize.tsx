import { usePaneResize, type PaneResize } from '@topos/ui/shared/ui/use-pane-resize.js';

import styles from './app-library.module.css';

const PREVIEW_WIDTH_DEFAULT = 384;
const PREVIEW_WIDTH_MIN = 300;
const PREVIEW_WIDTH_MAX = 720;
const TABLE_WIDTH_MIN = 320;

export type LibraryPreviewResize = PaneResize;

/**
 * 「我的文件」那根分隔条。
 *
 * 手势、键盘与夹紧都在 `usePaneResize` 里——对话区那一侧用的是同一份
 *（`rules` 里那条「一处实现两处共用」不是洁癖：两处各写一份之后，改了一边、另一边不动，
 * 而屏幕上看不出它们本该是同一个手势）。这里只留这一页自己的那几个数。
 */
export function useLibraryPreviewResize(): LibraryPreviewResize {
  return usePaneResize({
    variable: '--library-preview-width',
    className: styles.previewResizeHandle ?? '',
    label: '调整文件预览宽度',
    hook: 'data-library-preview-resize',
    min: PREVIEW_WIDTH_MIN,
    max: PREVIEW_WIDTH_MAX,
    otherMin: TABLE_WIDTH_MIN,
    initial: PREVIEW_WIDTH_DEFAULT,
  });
}
