export { AgentAvatar, AgentAvatarProvider, useAgentAvatar } from './shared/ui/AgentAvatar.js';
export type { AvatarRef, AvatarSource } from './shared/lib/avatar-source.js';

/** 召唤目录的纯函数、选择器小部件与头像，供插件界面经公开入口取用。 */
export {
  asSummonCatalog,
  avatarsByAgentOf,
  cardAvatarOf,
  forgetWorkspaceAvatars,
  memberLinesOf,
  rosterOf,
  summonBlurbOf,
  summonLinesOf,
  summonRefOfCard,
  summonTagsOf,
  summonedGroupOf,
} from './features/launchpad/model/summon-catalog.js';
export { cardFaceOf, personFaceOf } from './features/launchpad/ui/summon-face.js';
export { AssetPicker } from './features/launchpad/ui/AssetPicker.js';
export { SummonPicker } from './features/launchpad/ui/SummonPicker.js';
export { ComposerModel } from './features/models/ui/ComposerModel.js';
export type { LaunchpadAsset, SummonCard, SummonCatalog, SummonPerson } from './surface.js';
