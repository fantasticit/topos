/**
 * `@topos/plugin-image-generation` —— **把图画出来**（`image_generate` 一件工具）。
 *
 * ## 它与 `@topos/plugin-image-understanding` 为什么是两个包
 *
 * 两者从前同住一个 `@topos/plugin-vision`。拆开的理由逐字写在 `types.ts` 头部：
 * **能不能、哪个模型、哪个端点是三件各不相同的事**，加上一条只有这一半才有的——
 * **生图会往盘上写字节**，因此它要过 `guardWriteMode`，而识图不过。合成一格的后果很具体：
 * 插件页上只有一行「图像理解与生成」，「还差一件配置」那句话只能写成「尚未指定视觉
 * **或**生图模型」，于是一个只配了看图的用户看到一行「已启用」，而生图工具不在模型手里，
 * 没有任何一处说得出为什么。
 *
 * ## 引它**不等于**装上了
 *
 * `plugin.ts` 通过统一 registrar 贡献工具扩展；组合根只装载 catalog，不引本包实现。
 * 运行时还需要平台按 owner 交来的那一份模型绑定，本槽未绑定时贡献返回空表：
 *
 *  1. manifest 声明 `topos.image-generation` 模型槽；
 *  2. registrar 以 owner-bound 形态声明 `image_generate` 工具；
 *  3. 平台每轮只把本槽的绑定交给本插件，共享配置口袋里没有任何凭据。
 *
 * ## 从前还有第三件，删了
 *
 * 那一件是「`promptDirs` 加上提示词目录、`promptContext.flags` 并进一个标志」，它带来
 * `55-image-gen.md` 那一节。**那一节是 `image_generate` 自己描述的同义复述**，不少地方
 * 逐字相同（「画的不是事实，要对得上数据的图用代码画」「一次没画对把描述改细，别原样
 * 重试」）。系统提示词每一轮都发，工具描述也是；同一句话写两遍，付两遍钱。判据与守它的
 * 用例在 `test/no-prompt-section.test.ts`。
 *
 * 顺带消失的还有一个从前必须小心维护的不变量：「工具面与提示词面不许分岔」。
 * **只剩一个面之后，就没有第二个面能与它不一致了。**
 */
export { SUPPORTED_IMAGE_LABEL, extensionOf, mediaTypeOf, retargetExtension } from './media.js';

export {
  IMAGE_GENERATION_NAMESPACE,
  IMAGE_GENERATION_PLUGIN_ID,
  IMAGE_GENERATION_TOOL_NAME,
  type ImageBytes,
  type ImageGenerateInput,
  type ImageGenerationPort,
} from './types.js';

/**
 * 生成的那张图在转录里的那条**扩展事件**（`topos-plugin-surface` D1 的 L0）。
 *
 * 转出线上类型与那份描述本身，是为了让**宿主那侧的端到端用例**断言得到它——
 * 「模型画完图，转录里看得见」这条路跨了插件、组合根与传输层三段，而中间任何一段
 * 掉链子的现象都一样：屏幕上什么都没有，且没有任何一处报错。
 */
export {
  IMAGE_DELIVERED_EVENT_TYPE,
  IMAGE_GENERATED_EVENT,
  IMAGE_GENERATED_EVENT_TYPE,
  imageDeliveredSessionEvent,
  imageDisplayOf,
  imageGeneratedEvent,
  imageGeneratedSessionEvent,
  type GeneratedImage,
} from './events.js';

export {
  IMAGE_DELIVERY_FAILED_CODE,
  IMAGE_RECORD_FAILED_CODE,
  createGenerateTool,
  type GenerateOutlets,
} from './generate.js';

export {
  FILE_LIBRARY_PLUGIN_ID,
  ImageLibraryUnavailableError,
  createImageDelivery,
  type DeliveryOrigin,
  type ImageDelivery,
  type LandedImageFile,
} from './delivery.js';

export {
  IMAGE_GENERATION_CONFIG_KEY,
  IMAGE_GENERATION_MODEL_SLOT,
  imageGenerationToolExtension,
  type ImageGenerationHostConfig,
} from './runtime.js';

export { createImageGenerator, type ImageGenTransport } from './model-adapter.js';
export { migrate as migrateLegacyImageGenerationConfig } from './migrate.js';
export { createImageEditControl, IMAGE_EDIT_METHODS } from './edit-control.js';
export { createImageEditor, IMAGE_EDIT_SLOT, type ImageEditInput } from './edit-adapter.js';
