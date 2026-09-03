/**
 * 识图这一次外发：把一张图发给**某块能力指派的那个模型档案**，回一段文字。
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
 * ## 它不是「图像理解这块能力」，只是一次外发
 *
 * 能力（那件工具、装不装的判据）整块住在 `@topos/plugin-image-understanding`，
 * 而那个包**一个字节都不出网**（它自己有机检守着）：端点与密钥由组合根造好交进来。
 * 这里给的就是组合根要交的那样东西——一次纯粹的外发，不读任何配置、不认识任何工具。
 *
 * ## **绑定键由调用方给，core 不认识任何插件的名字**
 *
 * 从前这里写着 `visionProfileOf(doc)`——那个函数读的是 `ModelProfileDoc` 上一个叫
 * `visionId` 的具名字段，于是 core 认识「视觉」这个概念。现在查法是通用的
 * （`boundModelProfile(doc, key)`），而 `key` 是**组合根从插件包里引来的**那个串。
 *
 * ## 返回类型靠推断，不写插件那边的端口名
 *
 * 那个名字住在插件包里，而 core **不许**依赖任何插件（方向是反的）。TypeScript 是结构
 * 类型，装配点那边照样对得上；少一个名字就少一处将来要跟着改的东西。
 *
 * 走 `fetch` 而不是复用 `createOpenAITransport`：那条传输层吃的是带出身戳的会话历史
 * （`ModelMessage` 的 `PROVENANCE`），而这里发的不是对话，是一次旁路问答。它的**结果**
 * 以工具返回值进历史，「模型可见即已记录」由那条路保证。
 */
import { boundModelProfile, credentialHeaders } from './model-profiles.js';
import type { ModelProfile, ModelProfileDoc } from './model-profiles.js';

/**
 * 不给问题时问什么。
 *
 * **必须有一句真的话**：发一个空的文本块过去，端点那边等于什么都没问，回来的东西
 * 是随机的。这句话也刻意要求「把文字原样列出来」——识图最常见的用途是认一句报错。
 */
const DEFAULT_PROMPT = '描述这张图片的内容。如果里面有文字，把文字原样列出来。';

/**
 * 一次识图请求的入参。与 `@topos/plugin-image-understanding` 的 `ImageDescribeInput`
 * 结构相同。
 */
export interface ImageDescribeCall {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly question?: string | undefined;
}

/** 造这次外发时组合根要交的那两样。两样都有缺省，因此产线接线可以只给一个 `doc`。 */
export interface ImageDescribeOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  /**
   * 这一轮的中止信号。**必须由组合根闭进来**：工具面根本拿不到它——`ToolContext` 上
   * 只有 `policy` / `resolver` / `fs` / `blobs` / `ledger` / `progress`，而 `policy.sessionId`
   * 明写着「只用于遥测归因」。不给的后果是用户按下停止之后，一次生图仍要跑完几十秒。
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * 这块能力指派的那个档案配好了吗——配好了就造一次外发，没配就是 `undefined`。
 *
 * **`key` 由调用方给**：它是声明这块能力的那个插件包导出的绑定键，core 不认识它。
 *
 * 两种「没配」（没指派、指派的档案删了）在 `boundModelProfile` 那边合成同一个 `undefined`，
 * 而组合根据它决定**装不装那件工具**——装上一条问了必然失败的路，模型会反复重试直到把
 * 步数耗光（本仓真实发生过，用户实测「十四次调用」那一回）。
 *
 * **「密钥没填」不再算没配**：本地端点不校验凭据，档案配全了就装得上。云端点缺凭据时
 * 这条路装得上、跑起来由端点回一条鉴权失败——那条失败点名的就是凭据，比这里当场不装
 * 更说得清；代价是它不再被这道闸拦住。
 *
 * **不拿主力模型顶上**：把哪张截图发给谁，是用户要点头的事。
 */
export function imageDescriberFor(
  doc: ModelProfileDoc,
  key: string,
  options: ImageDescribeOptions = {},
): ((input: ImageDescribeCall) => Promise<string>) | undefined {
  const bound = boundModelProfile(doc, key);
  return bound === undefined
    ? undefined
    : createImageDescriber(bound.profile, bound.apiKey, options);
}

/** 真正那一次外发：chat completions + data URL。**档案与凭据在这一刻就闭进去了**。 */
export function createImageDescriber(
  profile: ModelProfile,
  apiKey: string,
  options: ImageDescribeOptions = {},
): (input: ImageDescribeCall) => Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (input: ImageDescribeCall): Promise<string> => {
    const response = await fetchImpl(`${profile.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...credentialHeaders(apiKey) },
      body: JSON.stringify(bodyOf(profile.model, input)),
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

/** 请求体。图按 data URL 带上——媒体类型以**内容**为准，由调用方认好再递进来。 */
function bodyOf(model: string, input: ImageDescribeCall): unknown {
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
