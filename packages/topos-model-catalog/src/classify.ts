import type { CatalogModality, ModelKind } from './types.js';

const RAW_TYPE_KINDS: Readonly<Record<string, ModelKind>> = {
  chat: 'chat',
  embedding: 'embedding',
  reranking: 'rerank',
  image: 'image',
  video: 'video',
  speech: 'speech',
  transcription: 'transcription',
  realtime: 'realtime',
};

/**
 * 名称规则，按序命中第一条。**只用来给用途一个默认选项**，不产出任何能力数值。
 *
 * 词边界是 `[^a-z0-9]`，不是「包含」：`wan` 要认 `Wan2.2-T2V`，不能认 `swan-large`。
 * 顺序有意义：`bge-reranker` 必须先于 `bge`。
 */
const NAME_RULES: readonly (readonly [RegExp, ModelKind])[] = [
  [/(^|[^a-z0-9])re-?rank/, 'rerank'],
  [/embed|(^|[^a-z0-9])(bge|m3e|e5)([^a-z0-9]|$)/, 'embedding'],
  [/realtime/, 'realtime'],
  [/(^|[^a-z0-9])tts([^a-z0-9]|$)|speech|(^|[^a-z0-9])gpt-audio/, 'speech'],
  [/whisper|transcri|(^|[^a-z0-9])(asr|stt)([^a-z0-9]|$)/, 'transcription'],
  [
    /video|(^|[^a-z0-9])[ti]2v([^a-z0-9]|$)|(^|[^a-z0-9])(sora|kling|vidu|pixverse|wan[0-9])/,
    'video',
  ],
  [/(^|[^a-z0-9])(image|dall-e|flux|stable-diffusion|sdxl)([^a-z0-9]|$)/, 'image'],
];

export function kindFromName(remoteId: string): ModelKind {
  const id = remoteId.toLowerCase();
  return NAME_RULES.find(([pattern]) => pattern.test(id))?.[1] ?? 'unknown';
}

/** 资料的 `type` 优先；没有时看输出模态。 */
export function kindOfRawModel(
  type: string | undefined,
  output: readonly CatalogModality[] | undefined,
): ModelKind {
  const explicit = type === undefined ? undefined : RAW_TYPE_KINDS[type];
  if (explicit !== undefined) {
    return explicit;
  }
  if (output === undefined || output.includes('text')) {
    return 'chat';
  }
  if (output.includes('image')) {
    return 'image';
  }
  if (output.includes('video')) {
    return 'video';
  }
  return output.includes('audio') ? 'speech' : 'chat';
}
