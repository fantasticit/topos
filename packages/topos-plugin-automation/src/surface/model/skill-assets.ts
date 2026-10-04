import type { LaunchpadAsset } from '@topos/ui/features/launchpad/model/launchpad-asset.js';

/** 本插件消费技能目录；通用 launchpad 不解释资产类型。 */
export function listedSkills(assets: readonly LaunchpadAsset[]): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.kind === 'skill');
}
