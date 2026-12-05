/**
 * OpenAI SDK 的唯一载入点。
 *
 * **SDK 只在第一次调用模型时才载入。** 它有一百五十多个文件，而后台服务与每个用到内核的插件都
 * 要载入本包：静态 import 让每次启动都多读两遍这棵树，Windows 冷启动时约两秒。
 *
 * 错误映射是同步的，所以留一个 {@link loadedOpenAISdk}：SDK 没载入时不可能有它抛出的错误，
 * 拿不到就说明这个错误不是它的。
 */
type OpenAISdk = typeof import('openai');

let loaded: OpenAISdk | undefined;
let loading: Promise<OpenAISdk> | undefined;

export function loadOpenAISdk(): Promise<OpenAISdk> {
  loading ??= import('openai').then((sdk) => {
    loaded = sdk;
    return sdk;
  });
  return loading;
}

export function loadedOpenAISdk(): OpenAISdk | undefined {
  return loaded;
}

/** 每次 SDK 请求的选项：只透传取消信号。两种线上形状共用这一处。 */
export function requestOptionsOf(context: { readonly signal?: AbortSignal | undefined }): {
  signal?: AbortSignal;
} {
  return context.signal === undefined ? {} : { signal: context.signal };
}
