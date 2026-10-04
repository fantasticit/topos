export interface LaunchpadAsset {
  /** 资产类型由声明它的插件解释；通用目录只透传。 */
  readonly kind: string;
  readonly id: string;
  readonly workspaceId: string;
  readonly summary?: string;
  /**
   * 给人看的称呼与职业，由后台报上来（见 `ListedAsset` 上的说明）。
   *
   * **`id` 仍是那份资产的标识**，选中时原样回传给后台——两者不可互换：
   * 拿人名去 `subagent_start` 派活，得到的是一句"没有这位专家"。
   */
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
}

export function launchpadEntries(
  assets: readonly LaunchpadAsset[],
  workspaceId: string,
): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.workspaceId === workspaceId);
}

export function listedExperts(assets: readonly LaunchpadAsset[]): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.kind === 'expert');
}

export function matchingAssets(
  assets: readonly LaunchpadAsset[],
  query: string,
): readonly LaunchpadAsset[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return assets;
  }
  return assets.filter(
    (asset) =>
      asset.id.toLowerCase().includes(needle) ||
      (asset.displayName ?? '').toLowerCase().includes(needle) ||
      (asset.summary ?? '').toLowerCase().includes(needle),
  );
}
