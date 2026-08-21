/**
 * 视觉能力接进一次运行的那几样：配置键、提示词标志、取配置。
 *
 * **本模块拿到的一律是装配好的东西**，自己造不出任何接缝——与 core 里那两道闸的要求
 * 一字不差，只是位置换了。具体到这个包：它连 `fetch` 都不认识。
 */
import type { AgentEventSink, Tool, ToolExtension } from '@topos/core';

import { createVisionTools } from './tools.js';
import { VISION_NAMESPACE, type VisionPort } from './types.js';

/**
 * 视觉装配在 `AgentConfig.extensions` / `ToolSuiteConfig.extensions` 里的键。
 *
 * **导出成常量**：组合根引它而不是抄 `'topos.vision'` 这个字面量——抄错的后果是整块
 * 视觉安静地不装，没有任何一处报错。这是本仓能力块历史上真实发生过的事故形态。
 *
 * 值取自 `VISION_NAMESPACE`：它与本包扩展事件的线上前缀是**同一个串**（理由写在那里）。
 */
export const VISION_CONFIG_KEY = VISION_NAMESPACE;

/**
 * `54-vision.md` 与 `55-image-gen.md` 两节各自的装配标志名。
 *
 * **两节两个标志，不是一节两句话。** 用户很可能只配了其中一样（看图的模型与生图的
 * 模型往往不是同一个，见 `types.ts` 头部）。合成一节的话，只配了看图的用户会拿到一段
 * 教他用 `image_generate` 的提示词，而那个工具不在表里——「工具没有却被教了怎么用」
 * 与「工具在手却从没被告知过」是同一个 bug 的两个方向，两种都不响。
 *
 * 标志名只能是 `[A-Za-z_][A-Za-z0-9_.]*`（core 的 `FLAG_CONDITION`），因此是 `imageGen`
 * 而不是 `image-gen`——写成带横杠的，`when` 那一行会在装配期抛 `INVALID_CONDITION`。
 */
export const VISION_PROMPT_FLAG = 'vision';
export const IMAGE_GEN_PROMPT_FLAG = 'imageGen';

/** 视觉装配的开关。**给一份即装上**，装出哪几件工具由 `port` 上有哪些方法决定。 */
export interface VisionConfig {
  readonly port: VisionPort;
}

/** 带 `extensions` 口袋的配置。core 一个键都不解释，能力块自己来取。 */
export interface VisionHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  /**
   * 宿主可见事件的出口（`ToolSuiteConfig.events`）。**由组合根给，本包不造。**
   *
   * 不给即生成的图不发那张卡——工具照跑、字节照落、返回值照给模型，只是没人看。
   * 那是**明确的降级**（命令行今天就不给），不是错误：`preview.seam` 那条样板的形态。
   */
  readonly events?: AgentEventSink | undefined;
}

/** 取本包那一份配置。没给即整块不装（没有工具、提示词里也不会提视觉）。 */
export function visionConfigOf(config: VisionHostConfig): VisionConfig | undefined {
  return config.extensions?.[VISION_CONFIG_KEY] as VisionConfig | undefined;
}

/**
 * 交给 `promptContext.flags` 的那两个标志。
 *
 * 与工具面读的是**同一个 `port`**，因此两面不可能分岔（论证在 `tools.ts` 头部）。
 * 组合根把它并进自己那份 flags 即可，不必也不该自己去判断这两个布尔。
 */
export function visionPromptFlags(config: VisionHostConfig): Readonly<Record<string, boolean>> {
  const port = visionConfigOf(config)?.port;
  return {
    [VISION_PROMPT_FLAG]: port?.describe !== undefined,
    [IMAGE_GEN_PROMPT_FLAG]: port?.generate !== undefined,
  };
}

/**
 * 交给 `ToolSuiteConfig.toolExtensions` 的那一条。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：后者是入参，组合根得在 `createToolSuite`
 * 之前把工具造出来；而这一条要读的 `extensions[VISION_CONFIG_KEY]` 正是那份配置本身，
 * 它只有到求值时才拿得到（`ToolExtensionContext.config`）。
 *
 * **本包没有 `register.ts`，因为它没有一处进程级注册**：不投影任何会话事件（视觉的
 * 结果以工具返回值进历史，「模型可见即已记录」由那条路保证）、不挂任何运行拦截器。
 * 别的插件包有那份文件是因为它们真的要往全局表里挂东西；这里造一个空的只会让下一个人
 * 以为「插件都得有个 register」，然后照着抄一个同样空的出来。
 *
 * ## 事件出口顺着**同一份配置**取，不另开一个参数
 *
 * `config.events` 与 `config.extensions` 是同一个对象上的两个字段，而这条贡献本来就
 * 拿得到它。做成 `visionToolExtension(emit)` 的话，组合根就得在装配之外再记一次
 * 「这次运行的事件发到哪」——于是同一个问题有了两个答案，而不一致的那天没有任何一处会红。
 * `@topos/plugin-work` 与 `@topos/plugin-artifact` 取的是同一个字段。
 */
export function visionToolExtension(): ToolExtension {
  return ({ config }): readonly Tool[] => {
    const vision = visionConfigOf(config as VisionHostConfig);
    if (vision === undefined) {
      return [];
    }
    const events = (config as VisionHostConfig).events;
    return createVisionTools({ port: vision.port, ...(events === undefined ? {} : { events }) });
  };
}
