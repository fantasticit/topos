import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { createVoiceSettings } from './settings.js';

export const VOICE_METHODS = [
  'voice-input.settings.read',
  'voice-input.settings.save',
  'voice-input.readiness',
] as const;
export async function handleVoiceControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
) {
  if (method === 'voice-input.readiness') {
    return {
      ready: false,
      needsConfig: '尚未连接转写引擎，语音输入暂不可用。您仍可使用键盘输入。',
    };
  }
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError(
      'VOICE_RUNTIME_UNAVAILABLE',
      '当前无法读取语音输入偏好。请重新打开应用后重试。',
    );
  }
  const dir = context.runtime.layout.user(context.userId).dataDir('voice-input');
  const settings = createVoiceSettings(context.runtime.storage.createDocStore(dir));
  try {
    if (method === 'voice-input.settings.read') {
      return { value: await settings.read(), availability: 'not-connected' };
    }
    if (
      method !== 'voice-input.settings.save' ||
      !Number.isSafeInteger(params.expectedRevision) ||
      params.patch === null ||
      typeof params.patch !== 'object' ||
      Array.isArray(params.patch)
    ) {
      throw new Error('VOICE_SETTINGS_INVALID');
    }
    return {
      value: await settings.save(
        params.expectedRevision as number,
        params.patch as Record<string, unknown>,
        context.signal,
      ),
      availability: 'not-connected',
    };
  } catch (error) {
    const code =
      error instanceof Error && /^VOICE_[A-Z_]+$/.test(error.message)
        ? error.message
        : 'VOICE_SETTINGS_UNREADABLE';
    throw new ControlError(
      code,
      '语音输入设置不可用：配置无法读取、已变化或转写引擎尚未连接。请重新读取设置后重试。',
    );
  }
}
export const voiceControl = controlContribution(VOICE_METHODS, handleVoiceControl);
