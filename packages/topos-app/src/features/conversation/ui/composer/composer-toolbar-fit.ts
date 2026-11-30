export type ToolbarFit = 'full' | 'icons' | 'tight' | 'wrapped';

export const toolbarFits: readonly ToolbarFit[] = ['full', 'icons', 'tight', 'wrapped'];
export const minimumModelLabelWidth = 48;
// 芯片外盒约有 41px 固定占位；最低可读宽度只按内层标签计算。
export const minimumSummonLabelWidth = 24;
export const toolbarUpgradeSpare = 8;
export const geometryTolerance = 0.5;

export interface ToolbarLabelWidths {
  readonly workspace: number;
  readonly permission: number;
  readonly thinking: number;
  readonly model: number;
}

export interface ToolbarRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export function fitsSummonLabel(actualWidth: number, naturalWidth: number): boolean {
  return actualWidth + geometryTolerance >= Math.min(naturalWidth, minimumSummonLabelWidth);
}

export function fitsToolbarText(
  fit: ToolbarFit,
  labelWidths: ToolbarLabelWidths,
  summonClipped: boolean,
  naturalWidths: ToolbarLabelWidths = labelWidths,
): boolean {
  const enough = (key: keyof ToolbarLabelWidths, minimum: number) =>
    labelWidths[key] + geometryTolerance >= Math.min(naturalWidths[key], minimum);
  if (fit === 'full') {
    return (
      !summonClipped &&
      enough('workspace', 24) &&
      enough('permission', 24) &&
      enough('thinking', 24) &&
      enough('model', minimumModelLabelWidth)
    );
  }
  if (fit === 'icons') {
    return (
      !summonClipped &&
      enough('workspace', 24) &&
      enough('permission', 24) &&
      enough('model', minimumModelLabelWidth)
    );
  }
  return enough('model', minimumModelLabelWidth);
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
    controls.some(
      (rect) =>
        rect.left < boundary.left - geometryTolerance ||
        rect.right > boundary.right + geometryTolerance,
    )
  ) {
    return false;
  }
  return !controls.some((rect, index) =>
    controls
      .slice(index + 1)
      .some(
        (other) =>
          Math.min(rect.right, other.right) - Math.max(rect.left, other.left) > geometryTolerance &&
          Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top) > geometryTolerance,
      ),
  );
}

export function chooseToolbarFit(
  current: ToolbarFit | null,
  fits: readonly boolean[],
  hasSpare: readonly boolean[],
): ToolbarFit {
  const currentIndex = current === null ? -1 : toolbarFits.indexOf(current);
  const nextIndex = toolbarFits.findIndex((_, index) => {
    if (!fits[index]) {
      return false;
    }
    return currentIndex < 0 || index >= currentIndex || hasSpare[index] === true;
  });
  return toolbarFits[nextIndex < 0 ? toolbarFits.length - 1 : nextIndex] ?? 'wrapped';
}
