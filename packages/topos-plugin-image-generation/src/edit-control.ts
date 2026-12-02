import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { createImageEditor, IMAGE_EDIT_SLOT } from './edit-adapter.js';
export const IMAGE_EDIT_METHODS = [
  'image-edit.readiness',
  'image-edit.start',
  'image-edit.cancel',
] as const;

/** 文件编辑 RPC 与工具共用协议适配器；附件回填由调用方持有的输入票据负责。 */
export function createImageEditControl() {
  const active = new Map<string, AbortController>();
  const handle = async (
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ) => {
    if (method === 'image-edit.readiness') {
      const ready =
        context.modelCalls !== undefined &&
        (await context.models?.isBound?.(IMAGE_EDIT_SLOT)) === true;
      return {
        ready,
        ...(ready ? {} : { needsConfig: '尚未绑定支持参考图编辑的模型。请配置编辑模型后重试。' }),
      };
    }
    const key = `${context.userId}:${context.workspaceId}:${String(params.operationId)}`;
    if (method === 'image-edit.cancel' && context.userId && context.workspaceId) {
      const pending = active.get(key);
      pending?.abort();
      return { cancelled: pending !== undefined };
    }
    if (
      method !== 'image-edit.start' ||
      !context.userId ||
      !context.workspaceId ||
      !context.modelCalls
    ) {
      throw new Error('IMAGE_EDIT_UNAVAILABLE');
    }
    const id = params.operationId;
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
      params.allowUpload !== true
    ) {
      throw new Error('IMAGE_EDIT_CONFIRMATION_REQUIRED');
    }
    if (active.has(key)) {
      throw new Error('IMAGE_EDIT_ACTIVE');
    }
    const request = inputOf(params);
    const abort = new AbortController();
    const signal = context.signal ? AbortSignal.any([context.signal, abort.signal]) : abort.signal;
    active.set(key, abort);
    try {
      const result = await context.modelCalls.invoke(
        IMAGE_EDIT_SLOT,
        async (binding, input, signal) =>
          createImageEditor(binding, { fetchImpl: fetch, signal })(input),
        request,
        signal,
      );
      signal.throwIfAborted();
      return {
        operationId: id,
        mediaType: result.mediaType,
        imageBase64: Buffer.from(result.bytes).toString('base64'),
      };
    } finally {
      active.delete(key);
    }
  };
  return controlContribution(IMAGE_EDIT_METHODS, handle, {
    modelSlots: [IMAGE_EDIT_SLOT],
    dataScope: 'user',
  });
}
function inputOf(params: Record<string, unknown>) {
  if (
    typeof params.referenceBase64 !== 'string' ||
    params.referenceBase64.length > 22_369_624 ||
    typeof params.prompt !== 'string' ||
    !params.prompt.trim() ||
    params.prompt.length > 16_384 ||
    typeof params.mediaType !== 'string'
  ) {
    throw new Error('IMAGE_EDIT_INPUT_INVALID');
  }
  const bytes = new Uint8Array(Buffer.from(params.referenceBase64, 'base64'));
  if (Buffer.from(bytes).toString('base64') !== params.referenceBase64) {
    throw new Error('IMAGE_EDIT_INPUT_INVALID');
  }
  return {
    prompt: params.prompt,
    reference: { bytes, mediaType: params.mediaType },
    ...(typeof params.size === 'string' ? { size: params.size } : {}),
  };
}
