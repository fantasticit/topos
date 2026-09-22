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
import { SUPPORTED_IMAGE_LABEL, imageMediaTypeOf } from './image-media.js';
import { boundModelProfile } from './model-profiles.js';
import type { ModelProfileDoc, ResolvedModelProfile } from './model-profiles.js';

/**
 * 一次生图请求的入参。与 `@topos/plugin-image-generation` 的 `ImageGenerateInput`
 * 结构相同。
 */
export interface ImageGenerateCall {
  readonly prompt: string;
  /** 期望尺寸，形如 `1024x1024`。**本端不校验、不猜缺省**：合法值是端点的属性。 */
  readonly size?: string | undefined;
}

/** 画出来的那张图。`mediaType` **以字节为准**。 */
export interface GeneratedImageBytes {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
}

export interface ImageGenTransport {
  readonly fetchImpl: typeof fetch;
  /** 这一轮的中止信号。**由组合根闭进来**——工具面根本拿不到它。 */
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
  if (profile.purpose === 'unclassified' && profile.legacyImageGenerationRoute !== undefined) {
    return profile.legacyImageGenerationRoute;
  }
  return profile.purpose === 'chat' && profile.outputModalities.includes('image')
    ? 'chat'
    : 'images';
}

/** 端点回来的那张图在哪：内联的 base64，或者一个要再取一次的地址。 */
type ImageSource = { readonly b64: string } | { readonly at: string };

/**
 * 这块能力指派的那个档案配好了吗——配好了就造一次外发，没配就是 `undefined`。
 *
 * 与 `imageDescriberFor` 逐条同构（**`key` 由调用方给，core 不认识任何插件的名字**），
 * 但**刻意不与它合成一个函数**：两次指派是两次不同的授权，用户往往只配其中一样，
 * 而合成一个的第一步一定是加一个「这次要哪一半」的参数——那正是被拆掉的那个盒子。
 */
export function imageGeneratorFor(
  doc: ModelProfileDoc,
  key: string,
  transport: Omit<ImageGenTransport, 'fetchImpl'> & { readonly fetchImpl?: typeof fetch },
): ((input: ImageGenerateCall) => Promise<GeneratedImageBytes>) | undefined {
  const bound = boundModelProfile(doc, key);
  return bound === undefined
    ? undefined
    : createImageGenerator(bound.profile, bound.apiKey, {
        ...transport,
        fetchImpl: transport.fetchImpl ?? fetch,
      });
}

/**
 * 造一个「画一张图」的函数。**档案与凭据在这一刻就闭进去了**，此后调用方只给描述。
 */
export function createImageGenerator(
  profile: ResolvedModelProfile,
  apiKey: string,
  transport: ImageGenTransport,
): (input: ImageGenerateCall) => Promise<GeneratedImageBytes> {
  const shape = shapeOf(profile);
  const url = `${profile.baseUrl}${shape === 'chat' ? '/chat/completions' : '/images/generations'}`;
  return async (input: ImageGenerateCall): Promise<GeneratedImageBytes> => {
    const configuredSize =
      profile.defaults.purpose === 'image-generation' ? profile.defaults.defaultSize : undefined;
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
    const mediaType = imageMediaTypeOf(bytes);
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
function bodyOf(shape: EndpointShape, model: string, input: ImageGenerateCall): unknown {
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
