export type ToolbarFit = 'full' | 'icons' | 'tight' | 'wrapped';

const fitsOrder: readonly ToolbarFit[] = ['full', 'icons', 'tight', 'wrapped'];
export const minimumModelLabelWidth = 48;

export interface ToolbarRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export function fitsToolbarText(
  fit: ToolbarFit,
  labelWidths: readonly number[],
  summonClipped: boolean,
): boolean {
  if (fit === 'full') {
    return (
      !summonClipped &&
      labelWidths.every((width, index) => width >= (index === 3 ? minimumModelLabelWidth : 24))
    );
  }
  if (fit === 'icons') {
    return !summonClipped && (labelWidths[3] ?? Number.POSITIVE_INFINITY) >= minimumModelLabelWidth;
  }
  return (labelWidths[3] ?? Number.POSITIVE_INFINITY) >= minimumModelLabelWidth;
}

export function fitsToolbarGeometry(
  boundary: ToolbarRect,
  controls: readonly ToolbarRect[],
  textClipped: boolean,
): boolean {
  if (textClipped) {
    return false;
  }
  if (
    controls.some((rect) => rect.left < boundary.left - 0.5 || rect.right > boundary.right + 0.5)
  ) {
    return false;
  }
  return !controls.some((rect, index) =>
    controls
      .slice(index + 1)
      .some(
        (other) =>
          Math.min(rect.right, other.right) - Math.max(rect.left, other.left) > 0.5 &&
          Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top) > 0.5,
      ),
  );
}

export function chooseToolbarFit(
  current: ToolbarFit | null,
  fits: readonly boolean[],
  spare: readonly number[],
): ToolbarFit {
  const currentIndex = current === null ? -1 : fitsOrder.indexOf(current);
  const nextIndex = fitsOrder.findIndex((_, index) => {
    if (!fits[index]) {
      return false;
    }
    return currentIndex < 0 || index >= currentIndex || (spare[index] ?? 0) >= 8;
  });
  return fitsOrder[nextIndex < 0 ? fitsOrder.length - 1 : nextIndex] ?? 'wrapped';
}
