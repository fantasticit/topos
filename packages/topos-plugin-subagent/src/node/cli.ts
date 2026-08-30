import { assetCliCommand } from './asset-cli.js';

export const EXPERT_CLI_COMMAND = assetCliCommand('expert', '专家', ({ workspace }) => ({
  names: () => workspace.experts.list(),
  read: (name) => workspace.experts.load(name),
  emptyHint: `一个专家都没有；专家是 ${workspace.scope.paths.experts}/<名>.json 这样一份配置。`,
}));
