import { type SkinManifest } from '@/shared/theme/skin.js';

/**
 * 用户在「外观」页里拨得动的那几格。**每一格都必须一路通到屏幕上**——
 * 摆一个点了没反应的控件是本仓明令的坏法，所以这个接口每加一个字段，
 * 同一轮要把落地（`applyAppearance`）、持久化（`appearance-sync.ts` 与宿主的
 * `DesktopAppearance`）、灌回（`hydrate-appearance`）四处一起走完。
 */
export interface Appearance {
  readonly reduceTransparency?: boolean | undefined;
  readonly font: string;
  readonly typeSize: number;
  readonly skin: SkinManifest;
  /**
   * 等宽字体。此前只有主题给得了（`skin.fonts.mono`），用户自己改不了——
   * 而代码块、路径、时刻这些地方用的都是它。
   */
  readonly monoFont: string;
  /** 代码块与差异视图的基准字号。与界面字号分开：读代码和读界面要的疏密本来就不同。 */
  readonly codeSize: number;
  /**
   * 减少动态效果。`system` 跟随操作系统，`reduce` 是**用户自己要求一律减少**。
   *
   * **没有「强制打开」那一档**：全仓三十处 `@media (prefers-reduced-motion: reduce)`
   * 是系统级媒体查询，CSS 里没有任何办法从外面把它关掉——真要做，得把那三十处逐个
   * 改成带开关的形态。那是一次单独的改动，不在这一轮里，所以这里只给两档，
   * 而不是摆一个点了不生效的第三档。
   */
  readonly motion: 'system' | 'reduce';
  /** 字体平滑：macOS 原生抗锯齿。关掉之后字重会显得重一些，有人就要那一档。 */
  readonly fontSmoothing: boolean;
}
