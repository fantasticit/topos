import { createVoiceLibrary } from './library.js';
import type { DocStore, ProcessContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { createVoiceSettings } from './settings.js';
import { createTranscriptionJobs } from './transcription-jobs.js';
import { VOICE_MODEL_SLOT } from './transcription.js';

export const VOICE_METHODS = [
  'voice-input.settings.read',
  'voice-input.settings.save',
  'voice-input.readiness',
  'voice-input.library.read',
  'voice-input.library.update',
  'voice-input.transcription.start',
  'voice-input.transcription.read',
  'voice-input.transcription.cancel',
] as const;

export function createVoiceControl() {
  const jobs = createTranscriptionJobs();
  const documents = new WeakMap<ProcessContext, Map<string, DocStore>>();
  function docsOf(context: PluginControlContext): DocStore {
    if (context.runtime === undefined || context.userId === undefined) {
      throw new Error('VOICE_RUNTIME_UNAVAILABLE');
    }
    let users = documents.get(context.runtime);
    if (users === undefined) {
      users = new Map();
      documents.set(context.runtime, users);
    }
    let docs = users.get(context.userId);
    if (docs === undefined) {
      const dir = context.runtime.layout.user(context.userId).dataDir('voice-input');
      docs = context.runtime.storage.createDocStore(dir);
      users.set(context.userId, docs);
    }
    return docs;
  }
  async function handle(
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ) {
    try {
      const ready =
        context.modelCalls !== undefined &&
        (await context.models?.isBound?.(VOICE_MODEL_SLOT)) === true;
      if (method === 'voice-input.readiness') {
        return {
          ready: false,
          transcriptionReady: ready,
          recordingReady: false,
          ...(ready
            ? {
                needsConfig:
                  '转写模型已绑定，本机音频端口尚未连接。可通过文件转写接口处理音频，录音输入暂不可用。',
              }
            : { needsConfig: '尚未绑定可用的转写模型。请配置语音输入模型，您仍可使用键盘输入。' }),
        };
      }
      const docs = docsOf(context);
      const settings = createVoiceSettings(docs, async () => ready);
      if (method === 'voice-input.library.read') {
        return createVoiceLibrary(docs).read();
      }
      if (method === 'voice-input.library.update') {
        return createVoiceLibrary(docs).update(params, context.signal);
      }
      if (method.startsWith('voice-input.transcription.')) {
        return await jobs.handle(context, docs, method, params);
      }
      if (method === 'voice-input.settings.read') {
        return { value: await settings.read(), availability: ready ? 'ready' : 'not-connected' };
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
        availability: ready ? 'ready' : 'not-connected',
      };
    } catch (error) {
      throw controlError(error);
    }
  }
  return controlContribution(VOICE_METHODS, handle, { modelSlots: [VOICE_MODEL_SLOT] });
}
function controlError(error: unknown): ControlError {
  const code =
    error instanceof Error && /^VOICE_[A-Z_0-9]+$/.test(error.message)
      ? error.message
      : 'VOICE_OPERATION_FAILED';
  return new ControlError(
    code,
    '语音操作未完成：配置不可用、请求已变化或服务未连接。请检查配置与当前操作状态后重试。',
  );
}
export const voiceControl = createVoiceControl();
export const handleVoiceControl = voiceControl.handle;
