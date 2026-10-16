/**
 * 图像理解能力的**端口**与词汇表。
 *
 * ## 这个包为什么与 `@topos/plugin-image-generation` 是两个包
 *
 * 「能识图的模型一般也能生图」**不成立**：Claude 全系不生图；GPT-4o 看得了图，生图要
 * `gpt-image-1` 走 `/images/generations`（另一个端点、另一种请求体）；只有 Gemini
 * flash-image 那类能在 chat 里直接出图。**能不能、哪个模型、哪个端点是三件各不相同的事。**
 *
 * 它们从前同住一个 `@topos/plugin-vision`，那个包对外只有一格能力开关、一句
 * 「尚未指定视觉**或**生图模型」。于是一个只配了看图的用户，在插件页上看到一行写着
 * 「已启用」的能力，而 `image_generate` 不在模型手里，没有任何一处说得出为什么。
 * **一格表达不了两件事**——这就是拆开的全部理由。
 *
 * ## 本包拥有协议外发，但不拥有平台配置
 *
 * 请求体、端点路径与回包解释属于本插件，因此真正的外发就在本包。平台只通过统一的只读
 * 模型绑定资源交付已经解析好的档案与凭据；插件不读配置文件、环境变量或 DocStore。
 * 这条界线不是洁癖：
 *
 *  - **把哪张截图发给谁，是用户要点头的事。** 端点与密钥只能来自用户为本插件指派的模型
 *    档案，不能回退到主模型，也不能由插件自行打开平台配置存储。
 *  - **可测。** 「端点回了 401」「端点回了空正文」这些形态，在单测里只是 fetch 的一个桩，
 *    不必去找一个真会那样答的端点。
 */

/** 一张图的字节与它的媒体类型。**两者必须同时给**：见 `media.ts` 头部。 */
export interface ImageBytes {
  readonly bytes: Uint8Array;
  /** `image/png` 这类。**以内容为准**，不以文件扩展名为准。 */
  readonly mediaType: string;
}

/**
 * 让模型看图：一次请求，按顺序附上 `images`。
 *
 * 多张图时 `images` 通常只有一张——工具已把它们拼成联系表；只有解不了格式时才是
 * 原图逐张附上。两种情形的问法由工具写进 `question`（`numbering.ts`），适配器只管发。
 */
export interface ImageDescribeInput {
  readonly images: readonly ImageBytes[];
  /** 这次具体想知道什么。不给由协议适配器使用稳定的缺省问题。 */
  readonly question?: string | undefined;
}

/**
 * 图像理解端口。**只有一个方法，而且不可缺省**：给了这份配置就装那件工具，没给就整块不装。
 *
 * 从前这里是一个带两个可选方法的 `VisionPort`，装配层按「有哪几个方法」决定装哪几件工具。
 * 拆成两个包之后那道判定没了——**判据变成了「组合根给没给这个包的配置」**，而那本来就是
 * 同一个事实的更直接的形态：少一层可选，就少一种自相矛盾的配置。
 *
 * 约定：失败**抛**，不返回错误对象。这与工具面的铁律（工具不抛错、返回结果）方向相反，
 * 是刻意的——端口是一条普通的异步调用，它的失败形态是异常；把异常翻成模型看得懂的
 * 一次工具拒绝，是工具那一层的职责（`describe.ts` 有一处 catch）。端口自己去拼
 * `ToolResult` 的话，本包就得把 core 的错误码表暴露给每一个宿主实现。
 *
 * **中止信号不在入参里，由组合根造端口时闭进去。** 工具面根本拿不到它：`ToolContext`
 * 上只有 `policy` / `resolver` / `fs` / `blobs` / `ledger` / `progress`，而 `policy` 里那个
 * `sessionId` 明写着「只用于遥测归因」。在入参上留一个永远没人填的 `signal`，比没有更糟
 * ——它看起来像是接好了。
 */
export interface ImageUnderstandingPort {
  readonly describe: (input: ImageDescribeInput) => Promise<string>;
}

/**
 * **本包在三个地方共用的那一个标识**：装配配置口袋里的键、模型绑定表里的键、
 * 以及能力块的包名之外的运行时名字。
 *
 * **必须是同一个字符串**——那本来就是「这一块能力」的名字，两个名字会让「这份配置是谁的」
 * 与「这条模型指派是谁的」在两张表里各答一次，而两次迟早不一样，且不一样的那天没有
 * 任何一处会红。
 *
 * **与包名 `@topos/plugin-image-understanding` 刻意不是同一个串**：那个是 npm 上的名字；
 * 这个是运行时命名空间。前者带斜杠与 `@`，当键不合适。
 */
export const IMAGE_UNDERSTANDING_NAMESPACE = 'topos.image-understanding';

/** 本包装出来的那件工具的名字。**只有一件**。 */
export const IMAGE_UNDERSTANDING_TOOL_NAME = 'image_describe';
