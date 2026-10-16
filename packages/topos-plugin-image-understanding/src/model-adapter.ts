/**
 * 识图这一次外发：把一张图发给**某块能力指派的那个模型档案**，回一段文字。
 *
 * ## 为什么住在插件，而不是 core 或某个宿主里
 *
 * 它此前叫 `visionSeamOf`，住在 `@topos/host/src/vision.ts`，**全仓零产线调用者**——
 * 有实现、有用例、有导出，没有人调（真正在跑的是那条已经退役的子进程插件，凭据靠
 * `TOPOS_VISION_*` 三个环境变量穿进子进程）。接线时两个组合根都要它，而模型档案本来
 * 就写着「三端共读同一份」（`model-profiles.ts` 开篇），凭据的查法也已经在 core。
 * 端点形状、请求体与回包解释都是图像理解能力自己的协议知识。把它留在 core 会让内核
 * 认识插件，把它复制进两个宿主则会产生两份实现并最终漂移；正确归属就是本插件。
 *
 * ## 它不是「图像理解这块能力」，只是一次外发
 *
 * 插件只从平台通用资源取得已经解析好的档案与凭据；它不读配置文件、环境变量或 DocStore。
 * 这里做的只是一次协议外发，不认识宿主，也不认识模型配置存储。
 *
 * 走 `fetch` 而不是复用 `createOpenAITransport`：那条传输层吃的是带出身戳的会话历史
 * （`ModelMessage` 的 `PROVENANCE`），而这里发的不是对话，是一次旁路问答。它的**结果**
 * 以工具返回值进历史，「模型可见即已记录」由那条路保证。
 */
import type { ResolvedModelProfile } from '@topos/core';

import type { ImageDescribeInput } from './types.js';

/**
 * 不给问题时问什么。
 *
 * **必须有一句真的话**：发一个空的文本块过去，端点那边等于什么都没问，回来的东西
 * 是随机的。这句话也刻意要求「把文字原样列出来」——识图最常见的用途是认一句报错。
 */
const DEFAULT_PROMPT = '描述这张图片的内容。如果里面有文字，把文字原样列出来。';

/** 协议适配器的可替换出网实现与本轮中止信号。 */
export interface ImageDescribeOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  /**
   * 这一轮的中止信号。**必须由工具扩展闭进来**：工具面根本拿不到它——`ToolContext` 上
   * 只有 `policy` / `resolver` / `fs` / `blobs` / `ledger` / `progress`，而 `policy.sessionId`
   * 明写着「只用于遥测归因」。不给的后果是用户按下停止之后，一次生图仍要跑完几十秒。
   */
  readonly signal?: AbortSignal | undefined;
}

/** 真正那一次外发：chat completions + data URL。**档案与凭据在这一刻就闭进去了**。 */
export function createImageDescriber(
  profile: ResolvedModelProfile,
  apiKey: string,
  options: ImageDescribeOptions = {},
): (input: ImageDescribeInput) => Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (input: ImageDescribeInput): Promise<string> => {
    const response = await fetchImpl(`${profile.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(profile.auth === 'bearer' ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(bodyOf(profile.remoteModelId, input)),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const text = await response.text();
    if (!response.ok) {
      // 状态码要带出去：模型据它分得清"没这个模型"与"密钥不对"。
      throw new Error(`图像理解端点返回 ${String(response.status)}：${text.slice(0, 200)}`);
    }
    const content = contentOf(text);
    if (content === undefined || content === '') {
      throw new Error(`图像理解端点没有回正文：${text.slice(0, 200)}`);
    }
    return content;
  };
}

/** 请求体。图按顺序以 data URL 带上——媒体类型以**内容**为准，由调用方认好再递进来。 */
function bodyOf(model: string, input: ImageDescribeInput): unknown {
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: input.question ?? DEFAULT_PROMPT },
          ...input.images.map((image) => ({
            type: 'image_url',
            image_url: {
              url: `data:${image.mediaType};base64,${Buffer.from(image.bytes).toString('base64')}`,
            },
          })),
        ],
      },
    ],
  };
}

/** 从 OpenAI 兼容的回包里取那段话。解析不出来就是 `undefined`，由调用方报错。 */
function contentOf(raw: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) {
    return undefined;
  }
  const message = (choices[0] as { message?: { content?: unknown } } | undefined)?.message;
  return typeof message?.content === 'string' ? message.content : undefined;
}
