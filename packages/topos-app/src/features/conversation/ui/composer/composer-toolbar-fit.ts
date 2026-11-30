export type ToolbarFit = 'full' | 'icons' | 'tight' | 'wrapped';

/** 轨道断点按可用宽度决定，不消费会话内容或访问历史。 */
export function toolbarFitForWidth(width: number): ToolbarFit {
  if (width >= 720) {
    return 'full';
  }
  if (width >= 560) {
    return 'icons';
  }
  if (width >= 440) {
    return 'tight';
  }
  return 'wrapped';
}
