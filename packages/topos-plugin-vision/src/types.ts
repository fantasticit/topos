/**
 * 视觉能力的**端口**与词汇表。
 *
 * ## 本包不出网，一个字节都不发
 *
 * `src/` 里没有 `fetch`、没有端点、没有密钥。真正的外发住在 `VisionPort` 后面，
 * 由**组合根**造好交进来（两个宿主用的是同一份：core 的 `visionPortOf`，它读用户在
 * 模型档案里单独指定的那两格——`visionId` 与 `imageGenId`）。
 * 这条界线不是洁癖：
 *
 *  - **把哪张截图发给谁，是用户要点头的事。** 端点与密钥来自用户在设置里指定的那个
 *    模型档案。让插件自己去读配置文件，等于把「读模型凭据」变成插件的一项能力——
 *    而这个包此后还会被第三方 fork。
 *  - **可测。** 「端点回了 401」「端点回了空正文」「端点回的图是 WebP 而模型要的是
 *    PNG」这些形态，在单测里只是端口的一个桩，不必去找一个真会那样答的端点。
 *
 * 它取代的是 `packages/topos-host/plugins/vision/index.mjs`——那是一个**子进程**插件，
 * 宿主要把 `TOPOS_VISION_API_KEY` 逐条塞进它的环境才跑得起来。那条路上模型凭据要穿过
 * 一次进程边界，且宿主为此专门开了个「只给自带的那个插件」的特例（`pluginEnvFor`）。
 * 搬进程内之后**那个特例整条消失**，密钥再也不进任何子进程的环境。
 *
 * ## 两个方法各自可缺省，因为它们是两次不同的授权
 *
 * 「能识图的模型一般也能生图」**不成立**：Claude 全系不生图；GPT-4o 看得了图，生图要
 * `gpt-image-1` 走 `/images/generations`（另一个端点、另一种请求体）；只有 Gemini
 * flash-image 那类能在 chat 里直接出图。因此两个方法各自可缺省，装配层**按方法在不在
 * 决定装不装那个工具**——这与现役那条「没配视觉就不装 `image_describe`」是同一条纪律：
 * 装上一条问了必然失败的路，模型会反复重试直到把步数耗光。
 */

/** 一张图的字节与它的媒体类型。**两者必须同时给**：见 `media.ts` 头部。 */
export interface ImageBytes {
  readonly bytes: Uint8Array;
  /** `image/png` 这类。**以内容为准**，不以文件扩展名为准。 */
  readonly mediaType: string;
}

/** 让视觉模型看一张图。 */
export interface VisionDescribeInput extends ImageBytes {
  /** 这次具体想知道什么。不给由端口自己决定问什么——本包不内置提示词。 */
  readonly question?: string | undefined;
}

/** 让模型生成一张图。 */
export interface VisionGenerateInput {
  readonly prompt: string;
  /**
   * 期望尺寸，形如 `1024x1024`。**本包不校验、不猜缺省**：合法值是端点的属性
   * （`gpt-image-1` 与 Gemini 认的集合不同），在这里内置一张表，表过期时的现象是
   * 「明明端点支持，插件先拒了」。不给即由端点自己决定。
   */
  readonly size?: string | undefined;
}

/**
 * 视觉端口。**两个方法各自可缺省**（理由见文件头）。
 *
 * 约定：失败**抛**，不返回错误对象。这与工具面的铁律（工具不抛错、返回结果）方向相反，
 * 是刻意的——端口是一条普通的异步调用，它的失败形态是异常；把异常翻成模型看得懂的
 * 一次工具拒绝，是工具那一层的职责（`describe.ts` / `generate.ts` 各有一处 catch）。
 * 端口自己去拼 `ToolResult` 的话，本包就得把 core 的错误码表暴露给每一个宿主实现。
 *
 * **中止信号不在入参里，由组合根造端口时闭进去。** 工具面根本拿不到它：`ToolContext`
 * 上只有 `policy` / `resolver` / `fs` / `blobs` / `ledger` / `progress`，而 `policy` 里那个
 * `sessionId` 明写着「只用于遥测归因」。在入参上留一个永远没人填的 `signal`，比没有更糟
 * ——它看起来像是接好了。组合根手上有 `run.signal`（现役 `enabledPluginTools` 正是那么
 * 拿的），闭进去即可。
 */
export interface VisionPort {
  readonly describe?: ((input: VisionDescribeInput) => Promise<string>) | undefined;
  readonly generate?: ((input: VisionGenerateInput) => Promise<ImageBytes>) | undefined;
}

/**
 * **本包在两个命名空间里共用的那一个标识。**
 *
 * 它同时是：装配配置口袋里的键（`VISION_CONFIG_KEY`），以及扩展事件线上类型的前缀
 * （`topos.vision.image`）。**必须是同一个字符串**——那本来就是「这一块能力」的名字，
 * 两个名字会让「这条事件是谁发的」与「这份配置是谁的」在两张表里各答一次，而两次迟早
 * 不一样，且不一样的那天没有任何一处会红。
 *
 * 住在 `types.ts` 是因为它必须是**叶子**：`events.ts` 在模块求值期就要用它算线上类型，
 * 而 `runtime.ts → tools.ts → generate.ts → events.ts` 已经是一条链——把它放在 `runtime.ts`
 * 里再由 `events.ts` 引回去就成了环，那条环的失败形态是模块初始化期的 TDZ 报错。
 *
 * **与包名 `@topos/plugin-vision` 刻意不是同一个串**：那个是 npm 上的名字，用在提示词
 * 来源标识上（`VISION_PLUGIN_ID`）；这个是运行时命名空间。前者带斜杠与 `@`，当事件
 * 类型前缀不合适。
 */
export const VISION_NAMESPACE = 'topos.vision';

/** 两件工具的名字。装配点在组合根：端口没有对应方法即那一件不装。 */
export const VISION_TOOL_NAMES = ['image_describe', 'image_generate'] as const;

export type VisionToolName = (typeof VISION_TOOL_NAMES)[number];
