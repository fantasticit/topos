/**
 * 图像理解接进一次运行的那几样：配置键、模型槽、取配置、工具贡献。
 *
 * **没有提示词那一样，那是刻意的。** 本包的前身带过一节 `54-vision.md`，而它逐句都能在
 * `image_describe` 自己的描述与入参说明里找到同义的一句，不少地方逐字相同。系统提示词
 * 每一轮都发，工具描述也是——同一句话写两遍，付两遍钱。判据与守它的用例在
 * `test/no-prompt-section.test.ts`。
 *
 * 本模块只接收平台按 owner 交来的那一份已解析绑定（`ownerBoundModelToolExtensionContribution`）；
 * 不读配置存储、不读共享配置口袋，也不要求宿主认识图像理解协议。协议适配器与工具都由本包自己装配。
 */
import type { ModelBindingSlot, Tool, ToolExtension } from '@topos/core';
import type { PluginPlatformHostConfig, PluginResolvedModelBinding } from '@topos/plugin-node-api';

import { createDescribeTool } from './describe.js';
import { createImageDescriber } from './model-adapter.js';
import { IMAGE_UNDERSTANDING_NAMESPACE } from './types.js';

/**
 * 本包装配在 `AgentConfig.extensions` / `ToolSuiteConfig.extensions` 里的键。
 *
 * **导出成常量**：组合根引它而不是抄 `'topos.image-understanding'` 这个字面量——抄错的
 * 后果是整块能力安静地不装，没有任何一处报错。这是本仓能力块历史上真实发生过的事故形态。
 */
export const IMAGE_UNDERSTANDING_CONFIG_KEY = IMAGE_UNDERSTANDING_NAMESPACE;

/**
 * **本包要一个模型，这里是它对宿主说的那句话。**
 *
 * 声明写在插件包里而不是宿主的能力块表里，是这次「插件自己配模型」的落点：宿主只是
 * `models: [IMAGE_UNDERSTANDING_MODEL_SLOT]` 地引它，绑定表、RPC 与界面三处都不认识
 * 「图像」这两个字，它们只认识「这一块声明了几个模型槽」。
 *
 * `key` 与配置键**同一个串**：一块能力只有一个运行时名字（理由在 `types.ts`）。
 */
export const IMAGE_UNDERSTANDING_MODEL_SLOT: ModelBindingSlot = {
  key: IMAGE_UNDERSTANDING_CONFIG_KEY,
  label: '备用图片理解模型',
  hint: '被查看的图片会发送到该模型档案配置的端点。',
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['image'], outputModalities: ['text'] }],
  },
};

/** 带 `extensions` 口袋的配置。core 一个键都不解释，能力块自己来取。 */
export type ImageUnderstandingHostConfig = PluginPlatformHostConfig;

/**
 * 交给 `ToolSuiteConfig.toolExtensions` 的那一条。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：后者会迫使组合根在 `createToolSuite` 前认识
 * 这件工具。绑定由 owner-bound 物化器只交给声明了本槽的本插件——它从前从所有插件共享的
 * 配置口袋里 `resolve`，那等于把明文 apiKey 摆在同进程任一插件面前。
 *
 * **本包没有 `register.ts`，因为它没有一处进程级注册**：不投影任何会话事件（识图的结果
 * 以工具返回值进历史，「模型可见即已记录」由那条路保证）、不挂任何运行拦截器。别的插件包
 * 有那份文件是因为它们真的要往全局表里挂东西；这里造一个空的只会让下一个人以为
 * 「插件都得有个 register」，然后照着抄一个同样空的出来。
 *
 * **一件都装不上是合法状态**：用户没为这一块指派模型时，这里返回空表。
 * 装一条问了必然失败的路比没有更糟——模型会反复重试直到把步数耗光。
 */
export function imageUnderstandingToolExtension(
  bound: PluginResolvedModelBinding | undefined,
): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    if (bound === undefined) {
      return [];
    }
    return [
      createDescribeTool(
        createImageDescriber(bound.profile, bound.apiKey, {
          fetchImpl: fetch,
          signal: run.signal,
        }),
        { nativeImageInput: config.modelInputModalities?.includes('image') === true },
      ),
    ];
  };
}
