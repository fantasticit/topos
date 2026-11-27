import { ControlError } from '@topos/core/plugin-control';
import { createAuxiliaryModelBindingAccess } from '@topos/plugin-node-api';
import { pluginInvocationLedgerOf, type OwnedPluginContribution } from '@topos/plugin-runtime';
import type { ToposHost } from './host.js';
import { auxiliaryModelTransport } from './auxiliary-model-transport.js';
import { readModelDoc } from './model-doc.js';
import { isPluginModelBound } from './plugin-model-status.js';

/** 控制贡献的定界文本调用；只交正文结果，不交凭据、会话历史或工具执行权。 */
export function controlModelCompletion(
  host: ToposHost,
  owner: OwnedPluginContribution,
  signal: AbortSignal,
) {
  return async (slot: string, prompt: string, callerSignal?: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    const registry = host.pluginContributions;
    if (registry === undefined || registry.generationState(owner.plugin) !== 'active') {
      throw new ControlError('CAPABILITY_UNAVAILABLE', '生成能力已失效，请重新打开后重试。');
    }
    const slots = registry.manifestOf(owner.plugin)?.capability.modelSlots ?? [];
    if (!slots.some((candidate) => (candidate as { key?: string }).key === slot)) {
      throw new ControlError('MODEL_SLOT_NOT_OWNED', '当前能力未声明所选模型槽。');
    }
    if (!(await isPluginModelBound(host, slot))) {
      throw new ControlError(
        'MODEL_UNAVAILABLE',
        '尚未配置可用生成模型，请在插件设置中配置后重试。',
      );
    }
    if (Buffer.byteLength(prompt) > 1024 * 1024) {
      throw new ControlError('LIMIT_EXCEEDED', '生成来源过大，请减少来源范围。');
    }
    const access = createAuxiliaryModelBindingAccess(
      await readModelDoc(host.process.docs),
      auxiliaryModelTransport,
      new Set([slot]),
    );
    const complete = access.completePrompt(slot);
    if (complete === undefined) {
      throw new ControlError('MODEL_UNAVAILABLE', '当前生成模型不可用，请重新配置。');
    }
    const combined = callerSignal === undefined ? signal : AbortSignal.any([signal, callerSignal]);
    const result = await pluginInvocationLedgerOf(registry).invoke(owner, (generationSignal) =>
      complete(prompt, AbortSignal.any([combined, generationSignal])),
    );
    combined.throwIfAborted();
    if (Buffer.byteLength(result) > 1024 * 1024) {
      throw new ControlError('LIMIT_EXCEEDED', '生成结果超过上限，请缩小来源后重新生成。');
    }
    if (registry.generationState(owner.plugin) !== 'active') {
      throw new ControlError('RESULT_UNKNOWN', '生成能力已更新，请重新读取结果。');
    }
    return result;
  };
}
