import { boundModelProfile, isModelCompatible } from '@topos/core';
import { createOwnedModelCalls, type PluginControlContribution } from '@topos/plugin-node-api';
import { assertOwnerBoundModelSlot, type OwnedPluginContribution } from '@topos/plugin-runtime';
import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';
import { modelKnowledgeOf } from './model-knowledge.js';
import { chooseSlotModel } from './model-slot-selection.js';
import { isPluginModelBound } from './plugin-model-status.js';
import { pluginModelSlots } from './plugin-model-slots.js';

/** 调用期现读绑定；凭据仅交给活动 owner 的协议回调。 */
export function createControlModelCalls(
  host: ToposHost,
  record: OwnedPluginContribution,
  signal?: AbortSignal,
) {
  const keys = (record.value as PluginControlContribution).modelSlots ?? [];
  for (const key of keys) {
    assertOwnerBoundModelSlot(host.pluginContributions!, record, key);
  }
  return createOwnedModelCalls(
    keys,
    async (key) => {
      if (host.pluginContributions?.generationState(record.plugin) !== 'active') {
        return undefined;
      }
      if (!(await isPluginModelBound(host, key))) {
        return undefined;
      }
      const binding = boundModelProfile(await readModelDoc(host.process.docs), key);
      const slot = pluginModelSlots(host).find((item) => item.key === key);
      if (binding === undefined || slot === undefined) {
        return undefined;
      }
      return isModelCompatible(binding.profile, slot.requirements) ? binding : undefined;
    },
    signal,
    async (key) => {
      if (host.pluginContributions?.generationState(record.plugin) !== 'active') {
        return undefined;
      }
      const slots = pluginModelSlots(host);
      const slot = slots.find((item) => item.key === key);
      if (slot === undefined) {
        return undefined;
      }
      const [doc, snapshot] = await Promise.all([
        readModelDoc(host.process.docs),
        modelKnowledgeOf(host).snapshot(),
      ]);
      return chooseSlotModel(doc, slot, slots, snapshot);
    },
  );
}
