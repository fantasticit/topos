/**
 * `@topos/plugin-image-understanding` —— **把图看懂**（`image_describe` 一件工具）。
 *
 * ## 它与 `@topos/plugin-image-generation` 为什么是两个包
 *
 * 两者从前同住一个 `@topos/plugin-vision`。拆开的理由逐字写在 `types.ts` 头部：
 * **能不能、哪个模型、哪个端点是三件各不相同的事**，而合成一格的后果很具体——插件页上
 * 只有一行「图像理解与生成」，它的「还差一件配置」那句话只能写成「尚未指定视觉**或**
 * 生图模型」，于是一个只配了看图的用户看到一行「已启用」，而生图工具不在模型手里，
 * 没有任何一处说得出为什么。
 *
 * ## 引它**不等于**装上了
 *
 * 这与 `@topos/plugin-memory` / `@topos/plugin-artifact` 不同：那两个包在 `register.ts` 里
 * 以 import 副作用往全局表挂东西，所以「引了就在」。本包一处进程级注册都没有
 * （理由写在 `runtime.ts` 的 `imageUnderstandingToolExtension` 上），因此组合根必须显式
 * 做两件事，**缺一件的后果都不报错**：
 *
 *  1. `extensions: { [IMAGE_UNDERSTANDING_CONFIG_KEY]: { port } }` —— 不给即整块不装；
 *  2. `toolExtensions: [imageUnderstandingToolExtension()]` —— 不给即模型看不了图。
 *
 * ## 从前还有第三件，删了
 *
 * 那一件是「`promptDirs` 加上提示词目录、`promptContext.flags` 并进一个标志」，它带来
 * `54-vision.md` 那一节。**那一节是 `image_describe` 自己描述的同义复述**，不少地方逐字
 * 相同（「你自己看不到图片」「不是像素级事实」）。系统提示词每一轮都发，工具描述也是；
 * 同一句话写两遍，付两遍钱。判据与守它的用例在 `test/no-prompt-section.test.ts`。
 *
 * 顺带消失的还有一个从前必须小心维护的不变量：「工具面与提示词面不许分岔」。
 * **只剩一个面之后，就没有第二个面能与它不一致了。**
 */
export { MAX_IMAGE_BYTES, MAX_IMAGE_MIB, SUPPORTED_IMAGE_LABEL, mediaTypeOf } from './media.js';

export {
  IMAGE_UNDERSTANDING_NAMESPACE,
  IMAGE_UNDERSTANDING_TOOL_NAME,
  type ImageBytes,
  type ImageDescribeInput,
  type ImageUnderstandingPort,
} from './types.js';

export { createDescribeTool } from './describe.js';

export {
  IMAGE_UNDERSTANDING_CONFIG_KEY,
  IMAGE_UNDERSTANDING_MODEL_SLOT,
  imageUnderstandingConfigOf,
  imageUnderstandingToolExtension,
  type ImageUnderstandingConfig,
  type ImageUnderstandingHostConfig,
} from './runtime.js';

/** 本包的 id。装配层要点名是谁贡献了这件工具时用它。 */
export const IMAGE_UNDERSTANDING_PLUGIN_ID = '@topos/plugin-image-understanding';
export { IMAGE_UNDERSTANDING_BUILTIN_PLUGIN } from './builtin-plugin.js';
