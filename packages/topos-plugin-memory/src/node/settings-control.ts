import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { MEMORY_ORGANIZER_MODEL_SLOT } from '../model-slots.js';
import { readMemorySettings, writeMemorySettings } from '../settings.js';

async function blockedReason(context: PluginControlContext): Promise<string | null> {
  if (!(await context.models?.isBound?.(MEMORY_ORGANIZER_MODEL_SLOT.key))) {
    return '尚未配置记忆整理模型。';
  }
  if (!(await context.capabilities?.isAvailable?.('work'))) {
    return '自动整理所需的工作项能力当前不可用。';
  }
  return null;
}

export async function memorySettingsControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const docs = context.runtime!.docs;
  if (method === 'memory.settings.update' && params.proposalFormation === false) {
    await writeMemorySettings(docs, false);
    return { proposalFormation: false };
  }
  if (method === 'memory.settings.update' && typeof params.proposalFormation !== 'boolean') {
    throw new ControlError('INVALID_PARAMS', '记忆候选设置格式无效。请重新切换该选项后重试。', {
      rpcCode: -32602,
    });
  }
  const proposalFormationBlockedReason = await blockedReason(context);
  if (method === 'memory.settings.update') {
    if (params.proposalFormation === true && proposalFormationBlockedReason !== null) {
      throw new ControlError('MEMORY_ORGANIZER_UNAVAILABLE', proposalFormationBlockedReason);
    }
    const settings = await writeMemorySettings(docs, params.proposalFormation as boolean);
    return { proposalFormation: settings.proposalFormation, proposalFormationBlockedReason };
  }
  const settings = await readMemorySettings(docs);
  return { proposalFormation: settings.proposalFormation, proposalFormationBlockedReason };
}
