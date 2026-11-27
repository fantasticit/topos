import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';
import type { ImageGenTransport } from './model-adapter.js';
import { mediaTypeOf } from './media.js';
import type { ImageBytes } from './types.js';

export const IMAGE_EDIT_SLOT = 'topos.image-edit';
export const IMAGE_EDIT_TOOL = 'image_edit';
export interface ImageEditInput {
  readonly prompt: string;
  readonly signal?: AbortSignal | undefined;
  readonly reference: ImageBytes;
  readonly size?: string | undefined;
}
export function canEdit(binding: PluginResolvedModelBinding): boolean {
  const profile = binding.profile;
  return (
    profile.inputModalities.includes('image') &&
    profile.inputModalities.includes('text') &&
    profile.outputModalities.includes('image') &&
    profile.purpose !== 'chat'
  );
}

/** 只实现文件编辑协议，不回退到文生图，不把本机地址交给供应商拉取。 */
export function createImageEditor(
  binding: PluginResolvedModelBinding,
  transport: ImageGenTransport,
) {
  return async (input: ImageEditInput): Promise<ImageBytes> => {
    const signals = [input.signal, transport.signal].filter(
      (one): one is AbortSignal => one !== undefined,
    );
    const signal = signals.length === 0 ? undefined : AbortSignal.any(signals);
    signal?.throwIfAborted();
    if (!canEdit(binding)) {
      throw new Error('IMAGE_EDIT_MODEL_INCOMPATIBLE');
    }
    validateReference(input.reference);
    const form = new FormData();
    form.set('model', binding.profile.remoteModelId);
    form.set('prompt', input.prompt);
    form.set('n', '1');
    if (input.size !== undefined) {
      form.set('size', input.size);
    }
    form.set(
      'image',
      new Blob([new Uint8Array(input.reference.bytes)], { type: input.reference.mediaType }),
      'reference.png',
    );
    const response = await transport.fetchImpl(
      `${binding.profile.baseUrl.replace(/\/+$/, '')}/images/edits`,
      {
        method: 'POST',
        body: form,
        headers:
          binding.profile.auth === 'bearer' ? { Authorization: `Bearer ${binding.apiKey}` } : {},
        ...(signal === undefined ? {} : { signal }),
      },
    );
    signal?.throwIfAborted();
    if (!response.ok) {
      throw new Error(`IMAGE_EDIT_HTTP_${String(response.status)}`);
    }
    const raw = await response.text();
    signal?.throwIfAborted();
    if (raw.length > 44_739_248) {
      throw new Error('IMAGE_EDIT_RESPONSE_TOO_LARGE');
    }
    const source = (JSON.parse(raw) as { data?: { b64_json?: unknown }[] }).data?.[0]?.b64_json;
    if (typeof source !== 'string' || !source) {
      throw new Error('IMAGE_EDIT_NO_OUTPUT');
    }
    const bytes = new Uint8Array(Buffer.from(source, 'base64'));
    const mediaType = mediaTypeOf(bytes);
    if (mediaType === undefined) {
      throw new Error('IMAGE_EDIT_INVALID_OUTPUT');
    }
    return { bytes, mediaType };
  };
}
function validateReference(image: ImageBytes): void {
  if (
    image.bytes.byteLength === 0 ||
    image.bytes.byteLength > 16_777_216 ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(image.mediaType) ||
    mediaTypeOf(image.bytes) !== image.mediaType
  ) {
    throw new Error('IMAGE_EDIT_REFERENCE_INVALID');
  }
}
