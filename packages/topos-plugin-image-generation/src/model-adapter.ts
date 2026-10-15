/**
 * 生图这一次外发：把一段描述发给**用户指定给生图用的那个模型档案**，拿回一张图的字节。
 *
 * ## 端点形状由那个模型名定，**本端不做探测**
 *
 * 「先试 `/images/generations`、失败就回落到 chat」这条被否了：那次失败要等一次真实
 * 往返才知道，而它的错误信息会指向错的地方——用户以为是额度或密钥问题，其实是端点
 * 选错了。哪个模型走哪条路，在**造端口的这一刻**就知道（用户配的是谁写在档案里）。
 *
 * 表的代价如实说：**它会过期**。新出一个在 chat 里出图的模型族，就得在这里加一条，
 * 而在那之前它会被当成专用端点那一档，第一次生图收到一条 404。这比探测好的地方在于
 * 那条 404 里印着我们请求的完整地址，看一眼就知道走错了路——探测那条给不出这句话。
 *
 * ## 回来的图**按字节认格式**
 *
 * 端点自报的 `mime` 与实际字节对不上是常态（同一个 `gpt-image-1` 在不同参数下回 PNG
 * 或 WebP）。照它说的报上去，落盘那一步就会写出一个名字在撒谎的文件。
 */
import type { ResolvedModelProfile } from '@topos/core';

import { SUPPORTED_IMAGE_LABEL, mediaTypeOf } from './media.js';
import { IMAGE_GENERATION_NAMESPACE, type ImageBytes, type ImageGenerateInput } from './types.js';

export interface ImageGenTransport {
  readonly fetchImpl: typeof fetch;
  /** 这一轮的中止信号，由工具扩展从通用 RunContext 闭进来。 */
  readonly signal?: AbortSignal | undefined;
}

/**
 * 在 **chat completions 里直接出图**的那些模型族。表以外一律走 `/images/generations`。
 *
 * 缺省选专用端点是因为那是 OpenAI 兼容生态里生图的常态形状；chat 出图今天只有
 * Gemini 的 flash-image 那一支（`gemini-2.5-flash-image*`）。
 */
type EndpointShape = 'images' | 'chat';

function shapeOf(profile: ResolvedModelProfile): EndpointShape {
  const legacy = profile.extensions?.[IMAGE_GENERATION_NAMESPACE];
  if (profile.purpose === 'unclassified' && typeof legacy === 'object' && legacy !== null) {
    const route = (legacy as { legacyRoute?: unknown }).legacyRoute;
    if (route === 'chat' || route === 'images') {
      return route;
    }
  }
  return profile.purpose === 'chat' && profile.outputModalities.includes('image')
    ? 'chat'
    : 'images';
}

/** 端点回来的那张图在哪：内联的 base64，或者一个要再取一次的地址。 */
type ImageSource = { readonly b64: string } | { readonly at: string };

function defaultSizeOf(profile: ResolvedModelProfile): string | undefined {
  if (profile.defaults.purpose !== 'image-generation') {
    return undefined;
  }
  const size = profile.defaults.defaultSize;
  if (size === undefined) {
    return undefined;
  }
  if (typeof size !== 'string' || size.trim() === '') {
    throw new TypeError('生图模型的 defaultSize 必须是非空字符串。');
  }
  return size;
}

/**
 * 造一个「画一张图」的函数。**档案与凭据在这一刻就闭进去了**，此后调用方只给描述。
 */
export function createImageGenerator(
  profile: ResolvedModelProfile,
  apiKey: string,
  transport: ImageGenTransport,
): (input: ImageGenerateInput) => Promise<ImageBytes> {
  const shape = shapeOf(profile);
  const url = `${profile.baseUrl}${shape === 'chat' ? '/chat/completions' : '/images/generations'}`;
  const configuredSize = defaultSizeOf(profile);
  return async (input: ImageGenerateInput): Promise<ImageBytes> => {
    const call =
      input.size === undefined && configuredSize !== undefined
        ? { ...input, size: configuredSize }
        : input;
    const raw = await postJson(
      url,
      bodyOf(shape, profile.remoteModelId, call),
      apiKey,
      profile.auth,
      transport,
    );
    const source = shape === 'chat' ? chatImageOf(raw) : imagesImageOf(raw);
    if (source === undefined) {
      // 这一句要印出**走的是哪条端点**：模型名与端点形状对不上时，它是唯一的线索。
      throw new Error(`生图端点没有回图（${url}）：${raw.slice(0, 200)}`);
    }
    const bytes = await bytesOf(source, transport);
    const mediaType = mediaTypeOf(bytes);
    if (mediaType === undefined) {
      throw new Error(
        `生图端点回的字节不是认得的图片格式（认得 ${SUPPORTED_IMAGE_LABEL}）：` +
          `${String(bytes.byteLength)} 字节。`,
      );
    }
    return { bytes, mediaType };
  };
}

/** 发一次 POST，回正文。HTTP 挂了就抛，**状态码与完整地址都要带出去**。 */
async function postJson(
  url: string,
  body: unknown,
  apiKey: string,
  auth: ResolvedModelProfile['auth'],
  transport: ImageGenTransport,
): Promise<string> {
  const response = await transport.fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth === 'bearer' ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify(body),
    ...(transport.signal === undefined ? {} : { signal: transport.signal }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`生图端点返回 ${String(response.status)}（${url}）：${text.slice(0, 200)}`);
  }
  return text;
}

/**
 * 请求体。两种形状差得很远，所以不共用字段。
 *
 * chat 那一档**没有 `size` 这个参数**，于是尺寸并进那段描述里——悄悄丢掉的话，
 * 模型要了 1024x1024、拿回来的是端点的缺省值，而没有任何一处说得出为什么。
 */
function bodyOf(shape: EndpointShape, model: string, input: ImageGenerateInput): unknown {
  if (shape === 'images') {
    return {
      model,
      prompt: input.prompt,
      n: 1,
      ...(input.size === undefined ? {} : { size: input.size }),
    };
  }
  const text =
    input.size === undefined ? input.prompt : `${input.prompt}\n\n期望尺寸：${input.size}`;
  return {
    model,
    messages: [{ role: 'user', content: text }],
    // 不声明的话 Gemini 那一支只回文字：那是"端点没给出图"里最难查的一种。
    modalities: ['image', 'text'],
  };
}

function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** `/images/generations` 的回包：`data[0]` 里可以是纯 Base64、Data URI 或下载地址。 */
function imagesImageOf(raw: string): ImageSource | undefined {
  const data = (parsed(raw) as { data?: unknown } | undefined)?.data;
  if (!Array.isArray(data)) {
    return undefined;
  }
  const first = data[0] as { b64_json?: unknown; url?: unknown } | undefined;
  if (
    typeof first?.b64_json === 'string' &&
    (inlineBase64Of(first.b64_json) ?? first.b64_json).trim() !== ''
  ) {
    return { b64: first.b64_json };
  }
  return typeof first?.url === 'string' && first.url.trim() !== '' ? { at: first.url } : undefined;
}

/** chat 回包里的图。两种落点都认：`message.images[]` 与 `message.content[]`。 */
function chatImageOf(raw: string): ImageSource | undefined {
  const choices = (parsed(raw) as { choices?: unknown } | undefined)?.choices;
  if (!Array.isArray(choices)) {
    return undefined;
  }
  const message = (choices[0] as { message?: { images?: unknown; content?: unknown } } | undefined)
    ?.message;
  const parts = [
    ...(Array.isArray(message?.images) ? message.images : []),
    ...(Array.isArray(message?.content) ? message.content : []),
  ] as readonly { image_url?: { url?: unknown } }[];
  const at = parts.map((part) => part.image_url?.url).find((one) => typeof one === 'string');
  return typeof at === 'string' ? { at } : undefined;
}

/** 把「图在哪」变成字节。Data URI 就地解，下载地址才再取一次。 */
async function bytesOf(source: ImageSource, transport: ImageGenTransport): Promise<Uint8Array> {
  if ('b64' in source) {
    return new Uint8Array(Buffer.from(inlineBase64Of(source.b64) ?? source.b64, 'base64'));
  }
  const inline = inlineBase64Of(source.at);
  if (inline !== undefined) {
    return new Uint8Array(Buffer.from(inline, 'base64'));
  }
  /*
   * **取图这一次不带 `Authorization`。** 端点给的下载地址通常是另一个域上的签名链接，
   * 把模型凭据发过去等于把它交给一个我们没打算信任的主机，而且没有任何一处会说。
   */
  const response = await transport.fetchImpl(source.at, {
    ...(transport.signal === undefined ? {} : { signal: transport.signal }),
  });
  if (!response.ok) {
    throw new Error(`生图端点给的地址取不回来（${String(response.status)}）：${source.at}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function inlineBase64Of(value: string): string | undefined {
  return /^data:[^,]*;base64,(.*)$/is.exec(value)?.[1];
}
