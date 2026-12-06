import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';

export const VOICE_MODEL_SLOT = 'topos.voice-input';
export interface AudioTranscriptionInput {
  readonly audio: Uint8Array;
  readonly mediaType: string;
  readonly language: 'auto' | 'zh-CN' | 'en';
}
const FORMATS: Readonly<Record<string, string>> = {
  'audio/wav': 'wav',
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
};

/** 服务返回的原文上限：只作证据层展示，不进持久化。 */
const DETAIL_LIMIT = 2000;

/** 服务拒绝时带上对方原文，界面在「查看原始信息」里原样展示。 */
export class VoiceServiceError extends Error {
  constructor(
    code: string,
    readonly detail: string,
  ) {
    super(code);
  }
}

/** 仅做一次文件转写；取消与失败均不自动重发可能计费的请求。 */
export async function transcribeAudio(
  binding: PluginResolvedModelBinding,
  input: AudioTranscriptionInput,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  signal?.throwIfAborted();
  const extension = FORMATS[input.mediaType];
  if (
    extension === undefined ||
    input.audio.byteLength === 0 ||
    input.audio.byteLength > 16_777_216
  ) {
    throw new Error('VOICE_AUDIO_INVALID');
  }
  const profile = binding.profile;
  if (!profile.inputModalities.includes('audio') || !profile.outputModalities.includes('text')) {
    throw new Error('VOICE_MODEL_INCOMPATIBLE');
  }
  const form = new FormData();
  form.set('model', profile.remoteModelId);
  form.set(
    'file',
    new Blob([new Uint8Array(input.audio)], { type: input.mediaType }),
    `recording.${extension}`,
  );
  if (input.language !== 'auto') {
    form.set('language', input.language === 'zh-CN' ? 'zh' : 'en');
  }
  const response = await fetchImpl(`${profile.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
    method: 'POST',
    body: form,
    headers: profile.auth === 'bearer' ? { Authorization: `Bearer ${binding.apiKey}` } : {},
    ...(signal === undefined ? {} : { signal }),
  });
  signal?.throwIfAborted();
  if (!response.ok) {
    const echoed = await response.text().catch(() => '');
    // 有的网关会把收到的凭据原样回显；原文进证据层之前先抹掉。
    const body = binding.apiKey === '' ? echoed : echoed.split(binding.apiKey).join('***');
    throw new VoiceServiceError(
      `VOICE_HTTP_${String(response.status)}`,
      `HTTP ${String(response.status)} ${body}`.trim().slice(0, DETAIL_LIMIT),
    );
  }
  const raw = await response.text();
  signal?.throwIfAborted();
  if (raw.length > 1_048_576) {
    throw new Error('VOICE_RESPONSE_TOO_LARGE');
  }
  const text = (JSON.parse(raw) as { text?: unknown }).text;
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('VOICE_NO_OUTPUT');
  }
  return text.trim();
}
