/** 宿主文档的明暗与背景图状态，供隔离界面同步自己的文档根节点。 */
export interface SurfaceAppearancePush {
  readonly kind: 'topos.surface.appearance';
  readonly scheme: 'light' | 'dark';
  readonly backgroundImage: 'on' | 'off';
}
