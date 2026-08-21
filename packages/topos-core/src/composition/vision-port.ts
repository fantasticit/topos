/**
 * 视觉端口：把一张图发给**用户指定给看图用的那个模型档案**（`visionProfileOf`）。
 *
 * ## 为什么住在 core，而不是某个宿主里
 *
 * 它此前叫 `visionSeamOf`，住在 `@topos/host/src/vision.ts`，**全仓零产线调用者**——
 * 有实现、有用例、有导出，没有人调（真正在跑的是那条已经退役的子进程插件，凭据靠
 * `TOPOS_VISION_*` 三个环境变量穿进子进程）。接线时两个组合根都要它，而模型档案本来
 * 就写着「三端共读同一份」（`model-profiles.ts` 开篇），凭据的查法也已经在 core。
 * 于是「拿这份凭据真的发一次」写成两份的下场，就是本仓反复吃亏的那一种：**同一件事
 * 两份实现然后漂移**，而漂移只在某个端点的具体回包上现形。
 *
 * ## 它不是「视觉这块能力」，只是一个端口
 *
 * 能力（两件工具、两节提示词、装不装的判据）整块住在 `@topos/plugin-vision`，
 * 而那个包**一个字节都不出网**（它自己有机检守着）：端点与密钥由组合根造好交进来。
 * 这里给的就是组合根要交的那样东西——一次纯粹的外发，不读任何配置、不认识任何工具。
 *
 * ## 返回类型靠推断，不写 `VisionPort`
 *
 * 那个名字住在插件包里，而 core **不许**依赖任何插件（方向是反的）。TypeScript 是结构
 * 类型，装配点那边照样对得上；少一个名字就少一处将来要跟着改的东西。
 *
 * 走 `fetch` 而不是复用 `createOpenAITransport`：那条传输层吃的是带出身戳的会话历史
 * （`ModelMessage` 的 `PROVENANCE`），而这里发的不是对话，是一次旁路问答。它的**结果**
 * 以工具返回值进历史，「模型可见即已记录」由那条路保证。
 */
import { createImageGenerator } from './image-gen-port.js';
import { imageGenProfileOf, visionProfileOf } from './model-profiles.js';
import type { ModelProfile, ModelProfileDoc } from './model-profiles.js';

/**
 * 不给问题时问什么。
 *
 * **必须有一句真的话**：发一个空的文本块过去，端点那边等于什么都没问，回来的东西
 * 是随机的。这句话也刻意要求「把文字原样列出来」——识图最常见的用途是认一句报错。
 */
const DEFAULT_PROMPT = '描述这张图片的内容。如果里面有文字，把文字原样列出来。';

/** 一次识图请求的入参。与 `@topos/plugin-vision` 的 `VisionDescribeInput` 结构相同。 */
export interface VisionDescribeCall {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly question?: string | undefined;
}

/** 造端口时组合根要交的那两样。两样都有缺省，因此产线接线可以只给一个 `doc`。 */
export interface VisionPortOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  /**
   * 这一轮的中止信号。**必须由组合根闭进来**：工具面根本拿不到它——`ToolContext` 上
   * 只有 `policy` / `resolver` / `fs` / `blobs` / `ledger` / `progress`，而 `policy.sessionId`
   * 明写着「只用于遥测归因」。不给的后果是用户按下停止之后，一次生图仍要跑完几十秒。
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * 造一个说 OpenAI 方言的视觉端口。**两半各自可缺省，两半都没配就没有端口**。
 *
 * - `describe` 跟着 `visionId` 那一格走，`generate` 跟着 `imageGenId` 那一格走。
 *   两格是**两次不同的授权**：能识图的模型一般也能生图不成立（论证在 `model-profiles.ts`
 *   的 `imageGenId` 上）。
 * - 装配层据「端口上有哪几个方法」决定装哪几件工具：装上一条问了必然失败的路，
 *   模型会反复重试直到把步数耗光——本轮真实发生过（用户实测「十四次调用」那一回）。
 * - **不拿主力模型顶上**。把哪张截图发给谁、由谁为一次生图计费，是用户要点头的事。
 */
export function visionPortOf(doc: ModelProfileDoc, options: VisionPortOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const seeing = visionProfileOf(doc);
  const drawing = imageGenProfileOf(doc);
  if (seeing === undefined && drawing === undefined) {
    return undefined;
  }
  return {
    ...(seeing === undefined ? {} : { describe: describeWith(seeing, fetchImpl, options) }),
    ...(drawing === undefined
      ? {}
      : {
          generate: createImageGenerator(drawing.profile, drawing.apiKey, {
            fetchImpl,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          }),
        }),
  };
}

/** 看图那一半：chat completions + data URL。 */
function describeWith(
  configured: { readonly profile: ModelProfile; readonly apiKey: string },
  fetchImpl: typeof fetch,
  options: VisionPortOptions,
): (input: VisionDescribeCall) => Promise<string> {
  const { profile, apiKey } = configured;
  return async (input: VisionDescribeCall): Promise<string> => {
    const response = await fetchImpl(`${profile.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(bodyOf(profile.model, input)),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const text = await response.text();
    if (!response.ok) {
      // 状态码要带出去：模型据它分得清"没这个模型"与"密钥不对"。
      throw new Error(`视觉端点返回 ${String(response.status)}：${text.slice(0, 200)}`);
    }
    const content = contentOf(text);
    if (content === undefined || content === '') {
      throw new Error(`视觉端点没有回正文：${text.slice(0, 200)}`);
    }
    return content;
  };
}

/** 请求体。图按 data URL 带上——媒体类型以**内容**为准，由调用方认好再递进来。 */
function bodyOf(model: string, input: VisionDescribeCall): unknown {
  const base64 = Buffer.from(input.bytes).toString('base64');
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: input.question ?? DEFAULT_PROMPT },
          { type: 'image_url', image_url: { url: `data:${input.mediaType};base64,${base64}` } },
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
