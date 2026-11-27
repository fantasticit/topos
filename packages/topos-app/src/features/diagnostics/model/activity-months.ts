export interface ActivityMonthBounds {
  readonly day: string;
  readonly left: number;
  readonly right: number;
}

/** 优先保留较新的月份；标签与下一枚可见标签之间留出最小间隔。 */
export function visibleActivityMonths(bounds: readonly ActivityMonthBounds[], gap = 6): string[] {
  const visible: string[] = [];
  let nextLeft = Infinity;
  for (let index = bounds.length - 1; index >= 0; index -= 1) {
    const label = bounds[index]!;
    if (label.right + gap <= nextLeft) {
      visible.unshift(label.day);
      nextLeft = label.left;
    }
  }
  return visible;
}
