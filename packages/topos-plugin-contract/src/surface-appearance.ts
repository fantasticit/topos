/** 宿主文档的明暗与背景图状态，供隔离界面同步自己的文档根节点。 */
export interface SurfaceAppearancePush {
  readonly kind: 'topos.surface.appearance';
  readonly scheme: 'light' | 'dark';
  readonly backgroundImage: 'on' | 'off';
}

/** 界面已把首次外观写入自己的文档，宿主此后才显示 iframe。 */
export interface SurfaceAppearanceReady {
  readonly kind: 'topos.surface.appearance-ready';
  readonly scheme: SurfaceAppearancePush['scheme'];
  readonly backgroundImage: SurfaceAppearancePush['backgroundImage'];
}
