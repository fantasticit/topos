/** 能在界面上编辑的资产。读写走宿主的 `${kind}.read` / `${kind}.write`。 */
export type AssetKind = 'skill' | 'expert' | 'workflow';
