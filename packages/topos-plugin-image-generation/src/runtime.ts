/**
 * 图像生成接进一次运行的那几样：配置键、模型槽、取配置、工具贡献。
 *
 * **没有提示词那一样，那是刻意的。** 本包的前身带过一节 `55-image-gen.md`，而它逐句都能在
 * `image_generate` 自己的描述与入参说明里找到同义的一句，不少地方逐字相同。系统提示词
 * 每一轮都发，工具描述也是——同一句话写两遍，付两遍钱。判据与守它的用例在
 * `test/no-prompt-section.test.ts`。
 *
 * **本模块拿到的一律是装配好的东西**，自己造不出任何接缝——与 core 里那两道闸的要求
 * 一字不差，只是位置换了。具体到这个包：它连 `fetch` 都不认识。
 */
import type { AgentEventSink, ModelBindingSlot, Tool, ToolExtension } from '@topos/core';

import { createGenerateTool } from './generate.js';
import { IMAGE_GENERATION_NAMESPACE, type ImageGenerationPort } from './types.js';

/**
 * 本包装配在 `AgentConfig.extensions` / `ToolSuiteConfig.extensions` 里的键。
 *
 * **导出成常量**：组合根引它而不是抄 `'topos.image-generation'` 这个字面量——抄错的
 * 后果是整块能力安静地不装，没有任何一处报错。这是本仓能力块历史上真实发生过的事故形态。
 *
 * 值取自 `IMAGE_GENERATION_NAMESPACE`：它与本包扩展事件的线上前缀、以及模型绑定表里的键
 * 是**同一个串**（理由写在那里）。
 */
export const IMAGE_GENERATION_CONFIG_KEY = IMAGE_GENERATION_NAMESPACE;

/**
 * **本包要一个模型，这里是它对宿主说的那句话。**
 *
 * 声明写在插件包里而不是宿主的能力块表里，是这次「插件自己配模型」的落点：宿主只是
 * `models: [IMAGE_GENERATION_MODEL_SLOT]` 地引它，绑定表、RPC 与界面三处都不认识
 * 「图像」这两个字，它们只认识「这一块声明了几个模型槽」。
 *
 * **与图像理解那一格是两次不同的指派**，不是同一格的别名：用户往往只配其中一样，
 * 而合成一格的后果很具体——能力页显示「已配置」，第一次生图返回 404。
 */
export const IMAGE_GENERATION_MODEL_SLOT: ModelBindingSlot = {
  key: IMAGE_GENERATION_CONFIG_KEY,
  label: '图像生成模型',
  hint: '生成图片的请求会发送到该模型档案配置的端点，并按其计费。',
  requirements: {
    anyOf: [
      { purpose: 'image-generation', inputModalities: ['text'], outputModalities: ['image'] },
      { purpose: 'chat', inputModalities: ['text'], outputModalities: ['image'] },
    ],
  },
};

/** 本包装配的开关。**给一份即装上那件工具，不给即整块不装。** */
export interface ImageGenerationConfig {
  readonly port: ImageGenerationPort;
}

/** 带 `extensions` 口袋的配置。core 一个键都不解释，能力块自己来取。 */
export interface ImageGenerationHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  /**
   * 宿主可见事件的出口（`ToolSuiteConfig.events`）。**由组合根给，本包不造。**
   *
   * 不给即生成的图不发那张卡——工具照跑、字节照落、返回值照给模型，只是没人看。
   * 那是**明确的降级**（命令行今天就不给），不是错误：`preview.seam` 那条样板的形态。
   */
  readonly events?: AgentEventSink | undefined;
}

/** 取本包那一份配置。没给即整块不装。 */
export function imageGenerationConfigOf(
  config: ImageGenerationHostConfig,
): ImageGenerationConfig | undefined {
  return config.extensions?.[IMAGE_GENERATION_CONFIG_KEY] as ImageGenerationConfig | undefined;
}

/**
 * 交给 `ToolSuiteConfig.toolExtensions` 的那一条。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：后者是入参，组合根得在 `createToolSuite`
 * 之前把工具造出来；而这一条要读的 `extensions[IMAGE_GENERATION_CONFIG_KEY]` 正是那份
 * 配置本身，它只有到求值时才拿得到（`ToolExtensionContext.config`）。
 *
 * **本包没有 `register.ts`，因为它没有一处进程级注册**：不投影任何会话事件（生成的结果
 * 以工具返回值进历史，「模型可见即已记录」由那条路保证）、不挂任何运行拦截器。别的插件包
 * 有那份文件是因为它们真的要往全局表里挂东西；这里造一个空的只会让下一个人以为
 * 「插件都得有个 register」，然后照着抄一个同样空的出来。
 *
 * ## 事件出口顺着**同一份配置**取，不另开一个参数
 *
 * `config.events` 与 `config.extensions` 是同一个对象上的两个字段，而这条贡献本来就
 * 拿得到它。做成 `imageGenerationToolExtension(emit)` 的话，组合根就得在装配之外再记一次
 * 「这次运行的事件发到哪」——于是同一个问题有了两个答案，而不一致的那天没有任何一处会红。
 * `@topos/plugin-work` 与 `@topos/plugin-artifact` 取的是同一个字段。
 *
 * **一件都装不上是合法状态**：用户没为这一块指派模型时，组合根就不给配置，这里返回空表。
 * 装一条问了必然失败的路比没有更糟——模型会反复重试直到把步数耗光。
 */
export function imageGenerationToolExtension(): ToolExtension {
  return ({ config }): readonly Tool[] => {
    const own = imageGenerationConfigOf(config as ImageGenerationHostConfig);
    if (own === undefined) {
      return [];
    }
    return [createGenerateTool(own.port.generate, (config as ImageGenerationHostConfig).events)];
  };
}
