import { summonProviderContribution } from '@topos/plugin-node-api';
import { companionStore } from './store.js';

/** 只从本插件持有的固定正文解析人格，不依赖原定义随后是否改动。 */
export const companionSummonProvider = summonProviderContribution({
  list: () => [],
  async resolve({ workspace }, id) {
    const state = await companionStore(
      workspace.process.docs,
      workspace.userId,
      workspace.workspaceId,
    ).read();
    const one = state.companions.find(
      (candidate) =>
        candidate.id === id &&
        ['active', 'provisioning', 'needs-attention'].includes(candidate.status),
    );
    return one === undefined
      ? undefined
      : {
          availableToolNames: one.toolNames,
          persona: {
            ...one.definition.persona,
            name: one.name,
            source: `snapshot:${one.definition.hash}`,
          },
        };
  },
});
