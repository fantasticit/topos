/**
 * `@topos/plugin-vision` —— 视觉：**把图看懂，以及把图画出来**。
 *
 * 它此前是 `packages/topos-host/plugins/vision/`（一个 `index.mjs` 加一份清单），走的是
 * **子进程插件协议**：宿主起 `node index.mjs --topos-tool image_describe`，入参放环境变量，
 * 结果从 stdout 读一行。搬进程内之后，三件事变了：
 *
 *  1. **模型凭据不再穿进程边界。** 那条路要宿主把 `TOPOS_VISION_API_KEY` 逐条塞进子进程的
 *     环境，为此专门开了个「只给自带的那个插件」的特例（`pluginEnvFor` / `BUNDLED_VISION_ID`）。
 *     现在端点与密钥留在宿主进程里，闭在组合根造的 `VisionPort` 后面。
 *  2. **边界判定归一。** 子进程那份自己写了 `path.resolve` + `startsWith`；现在走
 *     `guardWritePath` / `guardReadPath`——全仓唯一那一处。
 *  3. **多了生图**（`image_generate`），而它是一件**写入类**工具，因此过 `guardWriteMode`。
 *
 * ## 引它**不等于**装上了
 *
 * 这与 `@topos/plugin-memory` / `@topos/plugin-artifact` 不同：那两个包在 `register.ts` 里
 * 以 import 副作用往全局表挂东西，所以「引了就在」。本包一处进程级注册都没有
 * （理由写在 `runtime.ts` 的 `visionToolExtension` 上），因此组合根必须显式做三件事，
 * **缺一件的后果都不报错**：
 *
 *  1. `extensions: { [VISION_CONFIG_KEY]: { port } }` —— 不给即整块不装；
 *  2. `toolExtensions: [visionToolExtension()]` —— 不给即模型既看不了图也生不了图；
 *  3. `promptDirs` 加上 `visionPromptDir()`、`promptContext.flags` 并进
 *     `visionPromptFlags(config)` —— 不给即提示词里从头到尾没提过这两件工具。
 *
 * 第 2 与第 3 条**必须同进同出**：只给其中一样，得到的要么是「提示词教它用
 * `image_generate`、工具表里却没有」，要么是「工具在手却从没被告知过」。两种都不响。
 *
 * ## 装出哪几件工具，由端口说了算
 *
 * 「能识图的模型一般也能生图」不成立（论证在 `types.ts` 头部）。`VisionPort` 的两个方法
 * 各自可缺省，装配层按方法在不在决定装不装——用户只配了看图，就只有 `image_describe`，
 * 提示词里也只有那一节。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SectionOrigin } from '@topos/core';

export {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_MIB,
  SUPPORTED_IMAGE_LABEL,
  extensionOf,
  mediaTypeOf,
  retargetExtension,
} from './media.js';

export {
  VISION_NAMESPACE,
  VISION_TOOL_NAMES,
  type ImageBytes,
  type VisionDescribeInput,
  type VisionGenerateInput,
  type VisionPort,
  type VisionToolName,
} from './types.js';

/**
 * 生成的那张图在转录里的那条**扩展事件**（`topos-plugin-surface` D1 的 L0）。
 *
 * 转出线上类型与那份描述本身，是为了让**宿主那侧的端到端用例**断言得到它——
 * 「模型画完图，转录里看得见」这条路跨了插件、组合根与传输层三段，而中间任何一段
 * 掉链子的现象都一样：屏幕上什么都没有，且没有任何一处报错。
 */
export {
  VISION_IMAGE_EVENT,
  VISION_IMAGE_EVENT_TYPE,
  imageDisplayOf,
  imageGeneratedEvent,
  type GeneratedImage,
} from './events.js';

export { createVisionTools, type VisionToolsOptions } from './tools.js';

export {
  IMAGE_GEN_PROMPT_FLAG,
  VISION_CONFIG_KEY,
  VISION_PROMPT_FLAG,
  visionConfigOf,
  visionPromptFlags,
  visionToolExtension,
  type VisionConfig,
  type VisionHostConfig,
} from './runtime.js';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export const VISION_PLUGIN_ID = '@topos/plugin-vision';

/**
 * 本包自带的提示词节所在目录（`54-vision.md` 与 `55-image-gen.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产因此
 * 指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 *
 * order 是 **54 / 55**，落在 `PLUGIN_ORDER_RANGE = [50, 89]` 里，且在安全约束节之后。
 */
export const VISION_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`，因此这件事不能留给组合根自己拼**：缺省是核心来源，而核心
 * 来源允许的区间是 [0, 99]——一个宿主写 `{ dir: VISION_PROMPTS_DIR }` 而忘了 `origin`，
 * 本包声称 `order: 10` 的提示词会被照单收下，插到安全约束节**之前**，且没有任何一处报错。
 * 形态与 `memoryPromptDir()` / `artifactPromptDir()` 一字不差。
 */
export function visionPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: VISION_PROMPTS_DIR, origin: { kind: 'plugin', plugin: VISION_PLUGIN_ID } };
}
