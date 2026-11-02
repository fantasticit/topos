import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { MEMORY_ORGANIZER_MODEL_SLOT } from '../model-slots.js';
import { readMemorySettings, writeMemorySettings } from '../settings.js';

async function blockedReason(context: PluginControlContext): Promise<string | null> {
  if (!(await context.models?.isBound?.(MEMORY_ORGANIZER_MODEL_SLOT.key))) {
    return '尚未配置可用的记忆整理模型。请打开「插件」页的「插件」页签，在「内置插件」中进入「记忆」的「配置」，选择「模型」区域的「记忆整理模型」。完成后返回本页刷新状态。';
  }
  if (!(await context.capabilities?.isAvailable?.('work'))) {
    return '自动整理所需的「工作项」当前不可用。请打开「插件」页的「插件」页签，在「内置插件」中检查并启用「工作项」。完成后返回本页刷新状态。';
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
