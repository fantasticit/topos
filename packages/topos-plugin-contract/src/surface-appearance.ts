/** 跨文档共享的表面角色闭集，不允许任意CSS属性进入主题通道。 */
export const SURFACE_PROPERTIES = [
  '--surface-page',
  '--surface-card',
  '--surface-card-hover',
  '--surface-overlay',
  '--surface-input',
  '--surface-control',
  '--surface-row-hover',
  '--surface-row-selected',
  '--surface-border',
] as const;
export type SurfaceColors = Partial<Record<(typeof SURFACE_PROPERTIES)[number], string>>;

/** 宿主文档的明暗与背景图状态，供隔离界面同步自己的文档根节点。 */
export interface SurfaceAppearancePush {
  readonly kind: 'topos.surface.appearance';
  readonly scheme: 'light' | 'dark';
  readonly backgroundImage: 'on' | 'off';
  readonly surfaces?: SurfaceColors;
  /** 通用控件外观；旧消息缺席时恢复默认。 */
  readonly controlStyle?: 'default' | 'illustrated';
  readonly motion?: 'system' | 'reduce';
  /** 同一端口内递增；区分 A→B→A 时外观值相同的两次推送。 */
  readonly revision?: number;
}

/** 界面已把首次外观写入自己的文档，宿主此后才显示 iframe。 */
export interface SurfaceAppearanceReady {
  readonly kind: 'topos.surface.appearance-ready';
  readonly scheme: SurfaceAppearancePush['scheme'];
  readonly backgroundImage: SurfaceAppearancePush['backgroundImage'];
  readonly revision?: number;
}
