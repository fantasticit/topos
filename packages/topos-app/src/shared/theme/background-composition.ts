export interface BackgroundCompositionInput {
  readonly visibility?: number;
  readonly panelOpacity?: number;
  readonly blur?: number;
  readonly reduceTransparency?: boolean;
  readonly reduceMotion?: boolean;
  readonly scheme?: 'light' | 'dark';
  readonly platform?: 'macos' | 'windows' | 'linux' | 'browser';
}
export interface BackgroundComposition {
  readonly visibility: number;
  readonly backgroundAlpha: number;
  readonly panelOpacity: number;
  readonly blur: number;
  readonly stableOpacity: 1;
  readonly solidWindow: boolean;
  readonly playMedia: boolean;
}
function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  return value === undefined || !Number.isFinite(value)
    ? fallback
    : Math.min(max, Math.max(min, value));
}
/** 背景与内容分开合成；不创建媒体、不负责下载与销毁。 */
export function resolveBackgroundComposition(
  input: BackgroundCompositionInput,
): BackgroundComposition {
  const reduced = input.reduceTransparency === true;
  const visibility = reduced ? 0 : bounded(input.visibility, 100, 0, 100);
  return {
    visibility,
    backgroundAlpha: (visibility / 100) * (input.scheme === 'dark' ? 0.16 : 0.14),
    panelOpacity: reduced ? 1 : bounded(input.panelOpacity, 0.9, 0.88, 1),
    blur: reduced ? 0 : bounded(input.blur, 0, 0, 20),
    stableOpacity: 1,
    solidWindow: input.platform !== 'macos' || reduced,
    playMedia: input.reduceMotion !== true && visibility > 0,
  };
}
/** 外观模块可调用同一入口预览；稳定表面由 CSS 角色保持实底。 */
export function applyBackgroundComposition(
  root: HTMLElement,
  input: BackgroundCompositionInput,
): BackgroundComposition {
  const value = resolveBackgroundComposition(input);
  root.style.setProperty('--surface-veil-opacity', `${String(value.panelOpacity * 100)}%`);
  root.style.setProperty('--background-visibility', String(value.backgroundAlpha));
  root.style.setProperty('--background-blur', `${String(value.blur)}px`);
  root.dataset.backgroundMotion = value.playMedia ? 'play' : 'still';
  root.dataset.solidWindow = String(value.solidWindow);
  return value;
}
