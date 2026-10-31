import { boundModelProfile, isModelCompatible } from '@topos/core';
import { materializePluginModelBindingSlots } from '@topos/plugin-runtime';
import type { ToposHost } from './host.js';
import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { readModelDoc } from './model-doc.js';
import { pluginModelSlots } from './plugin-model-slots.js';

/** 控制面现读绑定状态，与运行装配共享活动槽集合，不返回凭据。 */
export async function isPluginModelBound(host: ToposHost, key: string): Promise<boolean> {
  const [doc, enabled] = await Promise.all([
    readModelDoc(host.process.docs),
    enabledPluginIdsOf(host),
  ]);
  const slots = materializePluginModelBindingSlots(host.pluginContributions, enabled);
  if (!slots.ownerBound.has(key)) {
    return false;
  }
  const slot = pluginModelSlots(host).find((candidate) => candidate.key === key);
  const bound = boundModelProfile(doc, key);
  return (
    slot !== undefined && bound !== undefined && isModelCompatible(bound.profile, slot.requirements)
  );
}
