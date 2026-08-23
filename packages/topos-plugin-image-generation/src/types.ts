/**
 * 图像生成能力的**端口**与词汇表。
 *
 * ## 这个包为什么与 `@topos/plugin-image-understanding` 是两个包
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
 * 还有一条只有这一半才有的：**生图是一件写入类工具**，它往盘上落字节，因此要过
 * `guardWriteMode` 那一闸（`generate.ts` 头部写着顺序）。识图那一半只读，不过那一闸。
 * 把「只读的外发」和「会写盘的外发」摆在同一个开关后面，本身就是把两种风险合成了一格。
 *
 * ## 本包不出网，一个字节都不发
 *
 * `src/` 里没有 `fetch`、没有端点、没有密钥（`test/public-surface.test.ts` 扫源码守着）。
 * 真正的外发住在 `ImageGenerationPort` 后面，由**组合根**造好交进来（两个宿主用的是
 * 同一份：core 的 `imageGeneratorFor`，它按本包导出的那个绑定键去查用户指派了哪个档案）。
 * 这条界线不是洁癖：
 *
 *  - **由谁为一次生图计费，是用户要点头的事。** 让插件自己去读配置文件，等于把
 *    「读模型凭据」变成插件的一项能力——而这个包此后还会被第三方 fork。
 *  - **可测。** 「端点回了 401」「端点回的图是 WebP 而模型要的是 PNG」这些形态，
 *    在单测里只是端口的一个桩，不必去找一个真会那样答的端点。
 */

/** 一张图的字节与它的媒体类型。**两者必须同时给**：见 `media.ts` 头部。 */
export interface ImageBytes {
  readonly bytes: Uint8Array;
  /** `image/png` 这类。**以内容为准**，不以文件扩展名为准。 */
  readonly mediaType: string;
}

/** 让模型生成一张图。 */
export interface ImageGenerateInput {
  readonly prompt: string;
  /**
   * 期望尺寸，形如 `1024x1024`。**本包不校验、不猜缺省**：合法值是端点的属性
   * （`gpt-image-1` 与 Gemini 认的集合不同），在这里内置一张表，表过期时的现象是
   * 「明明端点支持，插件先拒了」。不给即由端点自己决定。
   */
  readonly size?: string | undefined;
}

/**
 * 图像生成端口。**只有一个方法，而且不可缺省**：给了这份配置就装那件工具，没给就整块不装。
 *
 * 从前这里是一个带两个可选方法的 `VisionPort`，装配层按「有哪几个方法」决定装哪几件工具。
 * 拆成两个包之后那道判定没了——**判据变成了「组合根给没给这个包的配置」**，而那本来就是
 * 同一个事实的更直接的形态：少一层可选，就少一种自相矛盾的配置。
 *
 * 约定：失败**抛**，不返回错误对象。这与工具面的铁律（工具不抛错、返回结果）方向相反，
 * 是刻意的——端口是一条普通的异步调用，它的失败形态是异常；把异常翻成模型看得懂的
 * 一次工具拒绝，是工具那一层的职责（`generate.ts` 有一处 catch）。端口自己去拼
 * `ToolResult` 的话，本包就得把 core 的错误码表暴露给每一个宿主实现。
 *
 * **中止信号不在入参里，由组合根造端口时闭进去。** 工具面根本拿不到它：`ToolContext`
 * 上只有 `policy` / `resolver` / `fs` / `blobs` / `ledger` / `progress`，而 `policy` 里那个
 * `sessionId` 明写着「只用于遥测归因」。不给的后果是用户按下停止之后，一次生图仍要
 * 跑完几十秒。
 */
export interface ImageGenerationPort {
  readonly generate: (input: ImageGenerateInput) => Promise<ImageBytes>;
}

/**
 * **本包在三个地方共用的那一个标识**：装配配置口袋里的键、模型绑定表里的键、
 * 以及扩展事件线上类型的前缀（`topos.image-generation.image`）。
 *
 * **必须是同一个字符串**——那本来就是「这一块能力」的名字，两个名字会让「这条事件是谁发的」
 * 「这份配置是谁的」「这条模型指派是谁的」在三张表里各答一次，而三次迟早不一样，
 * 且不一样的那天没有任何一处会红。
 *
 * 住在 `types.ts` 是因为它必须是**叶子**：`events.ts` 在模块求值期就要用它算线上类型，
 * 而 `runtime.ts → generate.ts → events.ts` 已经是一条链——把它放在 `runtime.ts` 里再由
 * `events.ts` 引回去就成了环，那条环的失败形态是模块初始化期的 TDZ 报错。
 *
 * **与包名 `@topos/plugin-image-generation` 刻意不是同一个串**：那个是 npm 上的名字；
 * 这个是运行时命名空间。前者带斜杠与 `@`，当事件类型前缀不合适。
 */
export const IMAGE_GENERATION_NAMESPACE = 'topos.image-generation';

/** 本包装出来的那件工具的名字。**只有一件**。 */
export const IMAGE_GENERATION_TOOL_NAME = 'image_generate';
