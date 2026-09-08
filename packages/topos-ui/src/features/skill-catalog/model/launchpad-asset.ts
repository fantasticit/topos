export interface LaunchpadAsset {
  readonly kind: 'expert' | 'skill';
  readonly id: string;
  readonly workspaceId: string;
  /** 生效技能的头像资源引用；渲染与读取由宿主提供。 */
  readonly skillAvatar?:
    | {
        readonly workspaceId: string;
        readonly name: string;
        readonly path: string;
        readonly revision: string;
      }
    | undefined;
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

export function listedSkills(assets: readonly LaunchpadAsset[]): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.kind === 'skill');
}

export function listedExperts(assets: readonly LaunchpadAsset[]): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.kind === 'expert');
}

export function matchingSkills(
  skills: readonly LaunchpadAsset[],
  query: string,
): readonly LaunchpadAsset[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return skills;
  }
  return skills.filter((skill) => {
    const haystack = `${skill.id} ${skill.summary ?? ''}`.toLowerCase();
    return haystack.includes(needle);
  });
}
