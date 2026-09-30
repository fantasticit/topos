/**
 * **插件自有的生图协议适配器**：拿「用户指定给生图用的那个档案」真的画一张。
 *
 * 它与识图那一次外发**读的是另一个绑定键**，且两块能力各配各的——装配层按「这一块指派
 * 了没有」决定装不装那件工具。这条纪律的反面本轮真实发生过：装上一条问了必然失败的路，
 * 模型会反复重试直到把步数耗光（用户实测「十四次调用」那一回）。
 *
 * ## 三条判据
 *
 *  1. **端点形状由用户配的那个模型名定，不做探测。** 「先试 `/images/generations`、
 *     失败回落到 chat」被否了：那次失败要等一次真实往返才知道，而它的错误信息会指向
 *     错的地方（用户以为是额度问题，其实是端点选错了）。
 *  2. **媒体类型按字节认，不信端点自报的 `mime`。** 同一个 `gpt-image-1` 在不同参数下
 *     回 PNG 或 WebP；照它说的写下去，盘上就有一个名字在撒谎的文件。
 *  3. **端点没给出图要说得清**：回了话没回图、回了个空壳、HTTP 挂了，三种都得是一句
 *     人话，而不是一份 0 字节的"图"。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  boundModelProfile,
  imageDescriberFor,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
  type ModelProfile,
  type ModelProfileDoc,
} from '@topos/core';

import { createImageGenerator, type ImageGenTransport } from '@/model-adapter.js';
import type { ImageGenerateInput, ImageBytes } from '@/types.js';

function imageGeneratorFor(
  doc: ModelProfileDoc,
  key: string,
  transport: Omit<ImageGenTransport, 'fetchImpl'> & { readonly fetchImpl?: typeof fetch },
): ((input: ImageGenerateInput) => Promise<ImageBytes>) | undefined {
  const bound = boundModelProfile(doc, key);
  return bound === undefined
    ? undefined
    : createImageGenerator(bound.profile, bound.apiKey, {
        ...transport,
        fetchImpl: transport.fetchImpl ?? fetch,
      });
}

/** 两块能力各自的绑定键。**用例自己给**：core 不认识任何插件的名字。 */
const SEEING = 'topos.image-understanding';
const DRAWING = 'topos.image-generation';

/**
 * 把「查两个绑定 + 各造一次外发」包成组合根那一侧的形状。**这一层没有判定**：
 * 「配了就有、没配就没有」全在被测的那两个函数里。
 */
function visionPortOf(
  doc: ModelProfileDoc,
  options: { readonly fetchImpl: typeof fetch; readonly signal?: AbortSignal },
) {
  const describe = imageDescriberFor(doc, SEEING, options);
  const generate = imageGeneratorFor(doc, DRAWING, options);
  if (describe === undefined && generate === undefined) {
    return undefined;
  }
  return {
    ...(describe === undefined ? {} : { describe }),
    ...(generate === undefined ? {} : { generate }),
  };
}

const BASE = 'http://127.0.0.1:11434/v1';

const VISION = {
  id: 'v1',
  channelId: 'channel-1',
  displayName: '视觉',
  remoteModelId: 'qwen-vl',
  purpose: 'chat' as const,
  inputModalities: ['text', 'image'] as const,
  outputModalities: ['text'] as const,
  defaults: { purpose: 'chat' as const },
  fillUsage: [],
};

/** 走专用端点那一档：OpenAI 系的生图模型不在 chat 里出图。 */
const DRAW = {
  ...VISION,
  id: 'd1',
  displayName: '生图',
  remoteModelId: 'gpt-image-1',
  purpose: 'image-generation' as const,
  inputModalities: ['text'] as const,
  outputModalities: ['image'] as const,
  defaults: { purpose: 'image-generation' as const },
};

/** 在 chat completions 里直接出图的那一档。 */
const CHATTY = {
  ...VISION,
  id: 'g1',
  displayName: '对话生图',
  remoteModelId: 'image-chat',
  outputModalities: ['text', 'image'] as const,
};

/** PNG 文件头。**字节说了算**：下面几条回包里自报的 `mime` 一律是错的。 */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_B64 = Buffer.from(PNG_BYTES).toString('base64');

function docWith(...profiles: readonly ModelProfile[]) {
  const base = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'channel-1',
      displayName: '图像渠道',
      protocol: 'openai-compatible',
      baseUrl: BASE,
      auth: 'bearer',
    },
    'sk-image',
  );
  return profiles.reduce((doc, profile) => upsertModelProfile(doc, profile), base);
}

/** 只配了生图，没配视觉。 */
function drawingOnly() {
  return selectModelBinding(docWith(DRAW), DRAWING, 'd1')!;
}

interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/** 一个按 url 分派答案的假端点。答案给字符串即当正文，给字节即当二进制正文。 */
function endpoint(replies: Readonly<Record<string, unknown>>, status = 200) {
  const calls: Call[] = [];
  const impl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const reply = replies[url] ?? replies['*'];
    const bytes = reply instanceof Uint8Array ? reply : undefined;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (bytes === undefined ? JSON.stringify(reply) : '二进制'),
      arrayBuffer: async () => (bytes ?? new Uint8Array()).buffer,
    } as unknown as Response;
  };
  return { calls, impl: impl as unknown as typeof fetch };
}

const IMAGES_URL = `${BASE}/images/generations`;
const CHAT_URL = `${BASE}/chat/completions`;

describe('装不装生图这一半', () => {
  it('两格都没配就没有端口——不拿主力模型顶上', () => {
    expect(visionPortOf(EMPTY_MODEL_DOC, { fetchImpl: endpoint({}).impl })).toBeUndefined();
  });

  it('只配了视觉：端口只有看图那一半，生图那一半必须不在', () => {
    const port = visionPortOf(selectModelBinding(docWith(VISION), SEEING, 'v1')!, {
      fetchImpl: endpoint({}).impl,
    });

    expect([port?.describe === undefined, port?.generate === undefined]).toEqual([false, true]);
  });

  it('只配了生图：端口只有生图那一半——「能识图的模型一般也能生图」不成立', () => {
    const port = visionPortOf(drawingOnly(), { fetchImpl: endpoint({}).impl });

    expect([port?.describe === undefined, port?.generate === undefined]).toEqual([true, false]);
  });

  it('两格各配各的档案，两半读的不是同一个模型', async () => {
    const both = selectModelBinding(
      selectModelBinding(docWith(VISION, DRAW), SEEING, 'v1')!,
      DRAWING,
      'd1',
    )!;
    const stub = endpoint({
      [CHAT_URL]: { choices: [{ message: { content: '一张报错截图' } }] },
      [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] },
    });
    const port = visionPortOf(both, { fetchImpl: stub.impl });

    await port!.describe!({ bytes: PNG_BYTES, mediaType: 'image/png' });
    await port!.generate!({ prompt: '一只橘猫' });

    const models = stub.calls.map(
      (call) => (JSON.parse(String(call.init?.body)) as { model: string }).model,
    );
    expect(models).toEqual(['qwen-vl', 'gpt-image-1']);
  });
});

describe('端点形状由用户配的那个模型定，不做探测', () => {
  it('旧配置迁移出的未分类 Gemini 档案仍按显式兼容路由走 chat', async () => {
    const stub = endpoint({
      [CHAT_URL]: {
        choices: [
          { message: { images: [{ image_url: { url: `data:image/png;base64,${PNG_B64}` } }] } },
        ],
      },
    });
    await createImageGenerator(
      {
        ...CHATTY,
        baseUrl: BASE,
        auth: 'bearer',
        purpose: 'unclassified',
        defaults: { purpose: 'unclassified' },
        legacyImageGenerationRoute: 'chat',
      },
      'sk-image',
      { fetchImpl: stub.impl },
    )({
      prompt: '迁移后的请求',
    });

    expect(stub.calls.map((call) => call.url)).toEqual([CHAT_URL]);
  });

  it('生图专用模型走 /images/generations，请求体里带模型名与那段描述', async () => {
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] } });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    await port!.generate!({ prompt: '一只坐在窗台上的橘猫', size: '1024x1024' });

    expect(stub.calls.map((call) => call.url)).toEqual([IMAGES_URL]);
    const body = JSON.parse(String(stub.calls[0]?.init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'gpt-image-1',
      prompt: '一只坐在窗台上的橘猫',
      size: '1024x1024',
    });
    const headers = stub.calls[0]?.init?.headers as Record<string, string>;
    // 同一渠道的端点和凭据由渠道统一提供，不再按模型档案各存一份。
    expect(headers.Authorization).toBe('Bearer sk-image');
  });

  it('不给尺寸就一个字都不发——合法值是端点的属性，本端不猜缺省', async () => {
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] } });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    await port!.generate!({ prompt: '一只橘猫' });

    expect(Object.keys(JSON.parse(String(stub.calls[0]?.init?.body)) as object)).not.toContain(
      'size',
    );
  });

  it('没有单次尺寸时使用模型预设，单次尺寸优先', async () => {
    const configured = {
      ...DRAW,
      defaults: { purpose: 'image-generation' as const, defaultSize: '1024x1024' },
    };
    const doc = selectModelBinding(docWith(configured), DRAWING, configured.id)!;
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] } });
    const port = visionPortOf(doc, { fetchImpl: stub.impl });

    await port!.generate!({ prompt: '预设尺寸' });
    await port!.generate!({ prompt: '显式尺寸', size: '512x512' });

    expect(
      stub.calls.map((call) => (JSON.parse(String(call.init?.body)) as { size?: string }).size),
    ).toEqual(['1024x1024', '512x512']);
  });

  it('无认证渠道的图像请求不发 Authorization', async () => {
    const base = upsertModelChannel(
      EMPTY_MODEL_DOC,
      {
        id: 'channel-1',
        displayName: '无认证图像渠道',
        protocol: 'openai-compatible',
        baseUrl: BASE,
        auth: 'none',
      },
      undefined,
    );
    const doc = selectModelBinding(upsertModelProfile(base, DRAW), DRAWING, DRAW.id)!;
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] } });

    await imageGeneratorFor(doc, DRAWING, { fetchImpl: stub.impl })!({ prompt: '一只橘猫' });

    const headers = stub.calls[0]?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('在 chat 里出图的那一档走 /chat/completions，图从回包里取', async () => {
    const stub = endpoint({
      [CHAT_URL]: {
        choices: [
          { message: { images: [{ image_url: { url: `data:image/jpeg;base64,${PNG_B64}` } }] } },
        ],
      },
    });
    const port = visionPortOf(selectModelBinding(docWith(CHATTY), DRAWING, 'g1')!, {
      fetchImpl: stub.impl,
    });

    const image = await port!.generate!({ prompt: '一只橘猫' });

    expect(stub.calls.map((call) => call.url)).toEqual([CHAT_URL]);
    expect(image.bytes).toEqual(PNG_BYTES);
  });

  it('chat 那一档没有尺寸这个参数，尺寸并进那段描述——不许悄悄丢掉', async () => {
    const stub = endpoint({
      [CHAT_URL]: {
        choices: [
          { message: { images: [{ image_url: { url: `data:image/png;base64,${PNG_B64}` } }] } },
        ],
      },
    });
    const port = visionPortOf(selectModelBinding(docWith(CHATTY), DRAWING, 'g1')!, {
      fetchImpl: stub.impl,
    });

    await port!.generate!({ prompt: '一只橘猫', size: '1024x1024' });

    const body = JSON.parse(String(stub.calls[0]?.init?.body)) as {
      messages: readonly { content: string }[];
    };
    expect(body.messages[0]?.content).toContain('1024x1024');
    expect(body.messages[0]?.content).toContain('一只橘猫');
  });
});

describe('回来的图按字节认，不信端点自报的那个 mime', () => {
  it('qwen_image 返回无 URL 的 Base64 Data URI 时，解出图片而不是把前缀当成字节', async () => {
    const profile = { ...DRAW, remoteModelId: 'qwen_image' };
    const doc = selectModelBinding(docWith(profile), DRAWING, profile.id)!;
    const stub = endpoint({
      [IMAGES_URL]: { data: [{ url: null, b64_json: `data:image/jpeg;base64,${PNG_B64}` }] },
    });

    const image = await imageGeneratorFor(doc, DRAWING, { fetchImpl: stub.impl })!({
      prompt: '一只橘猫',
    });

    expect(image.bytes).toEqual(PNG_BYTES);
    expect(image.mediaType).toBe('image/png');
    expect(stub.calls.map((call) => call.url)).toEqual([IMAGES_URL]);
  });

  it('seedream-5-flash 返回 Base64 且没有 URL 时直接使用图片字节', async () => {
    const profile = { ...DRAW, remoteModelId: 'seedream-5-flash' };
    const doc = selectModelBinding(docWith(profile), DRAWING, profile.id)!;
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] } });

    const image = await imageGeneratorFor(doc, DRAWING, { fetchImpl: stub.impl })!({
      prompt: '一只橘猫',
    });

    expect(image.bytes).toEqual(PNG_BYTES);
    expect(stub.calls.map((call) => call.url)).toEqual([IMAGES_URL]);
  });

  it.each(['', 'data:image/png;base64,'])(
    'Base64 字段为空（%s）但 URL 有效时继续取 URL',
    async (b64Json) => {
      const at = 'http://127.0.0.1:11434/blobs/cat';
      const stub = endpoint({
        [IMAGES_URL]: { data: [{ b64_json: b64Json, url: at }] },
        [at]: PNG_BYTES,
      });

      const image = await visionPortOf(drawingOnly(), { fetchImpl: stub.impl })!.generate!({
        prompt: '一只橘猫',
      });

      expect(image.bytes).toEqual(PNG_BYTES);
      expect(stub.calls.map((call) => call.url)).toEqual([IMAGES_URL, at]);
    },
  );

  it('专用端点自报 jpeg 而字节是 PNG，认的是 PNG', async () => {
    const stub = endpoint({
      [IMAGES_URL]: { data: [{ b64_json: PNG_B64, mime_type: 'image/jpeg' }] },
    });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    const image = await port!.generate!({ prompt: '一只橘猫' });

    expect([image.mediaType, [...image.bytes]]).toEqual(['image/png', [...PNG_BYTES]]);
  });

  it('端点只给了下载地址时会去取回来，媒体类型仍按取回的字节认', async () => {
    const at = 'http://127.0.0.1:11434/blobs/cat';
    const stub = endpoint({
      [IMAGES_URL]: { data: [{ url: at }] },
      [at]: PNG_BYTES,
    });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    const image = await port!.generate!({ prompt: '一只橘猫' });

    expect(stub.calls.map((call) => call.url)).toEqual([IMAGES_URL, at]);
    expect([image.mediaType, [...image.bytes]]).toEqual(['image/png', [...PNG_BYTES]]);
  });

  it('回来的字节不是认得的图片格式就抛——不猜，猜错的是一个写进盘里的坏文件', async () => {
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: 'bm90LWFuLWltYWdl' }] } });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    await expect(port!.generate!({ prompt: '一只橘猫' })).rejects.toThrow();
  });
});

describe('端点没给出图要说得清', () => {
  it('HTTP 失败要说得出是几，还要说清这次走的是哪条端点', async () => {
    const stub = endpoint({ [IMAGES_URL]: { error: '没这个模型' } }, 404);
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    await expect(port!.generate!({ prompt: '一只橘猫' })).rejects.toThrow(
      /404[\s\S]*images\/generations|images\/generations[\s\S]*404/,
    );
  });

  it('回了个没有图的壳也算失败，不许交出一份 0 字节的"图"', async () => {
    const stub = endpoint({ [IMAGES_URL]: { data: [] } });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl });

    await expect(port!.generate!({ prompt: '一只橘猫' })).rejects.toThrow();
  });

  it('chat 那一档只回了话没回图，同样算失败', async () => {
    const stub = endpoint({ [CHAT_URL]: { choices: [{ message: { content: '我画不了' } }] } });
    const port = visionPortOf(selectModelBinding(docWith(CHATTY), DRAWING, 'g1')!, {
      fetchImpl: stub.impl,
    });

    await expect(port!.generate!({ prompt: '一只橘猫' })).rejects.toThrow();
  });
});

describe('中止信号由组合根闭进来——工具面根本拿不到它', () => {
  it('这一轮被中止时，生图那次外发带着同一个信号', async () => {
    const controller = new AbortController();
    const stub = endpoint({ [IMAGES_URL]: { data: [{ b64_json: PNG_B64 }] } });
    const port = visionPortOf(drawingOnly(), { fetchImpl: stub.impl, signal: controller.signal });

    await port!.generate!({ prompt: '一只橘猫' });

    expect(stub.calls[0]?.init?.signal).toBe(controller.signal);
  });
});
