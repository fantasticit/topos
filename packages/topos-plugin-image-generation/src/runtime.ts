import { createEditTool } from './edit.js';
import { createImageEditor, canEdit } from './edit-adapter.js';
/**
 * 图像生成接进一次运行的那几样：命名空间、模型槽与工具贡献。
 *
 * **没有提示词那一样，那是刻意的。** 本包的前身带过一节 `55-image-gen.md`，而它逐句都能在
 * `image_generate` 自己的描述与入参说明里找到同义的一句，不少地方逐字相同。系统提示词
 * 每一轮都发，工具描述也是——同一句话写两遍，付两遍钱。判据与守它的用例在
 * `test/no-prompt-section.test.ts`。
 *
 * 运行时先对贡献 owner 与 manifest 模型槽，再只解析那一格绑定；本包的
 * factory 只收到绑定结果，看不到可查其它槽的 resolver。
 */
import type {
  AgentEventSink,
  ModelBindingSlot,
  RunContext,
  Tool,
  ToolExtension,
} from '@topos/core';
import type { PluginPeerAccess, PluginResolvedModelBinding } from '@topos/plugin-node-api';

import { createImageDelivery } from './delivery.js';
import { createGenerateTool, type GenerateOutlets } from './generate.js';
import { createImageGenerator } from './model-adapter.js';
import { IMAGE_GENERATION_NAMESPACE } from './types.js';

/**
 * 本包的运行时命名空间，同时也是模型槽键。
 *
 * **导出成常量**：manifest、事件与运行时声明共同使用，避免同一块能力出现多个名字。
 *
 * 值取自 `IMAGE_GENERATION_NAMESPACE`：它与模型绑定表里的键是**同一个串**（理由写在那里）。
 */
export const IMAGE_GENERATION_CONFIG_KEY = IMAGE_GENERATION_NAMESPACE;

/**
 * **本包要一个模型，这里是它对宿主说的那句话。**
 *
 * 声明写在插件包与 manifest 里而不是宿主装配代码里。绑定表、RPC 与界面只认识
 * 「这一块声明了几个模型槽」，运行时按 owner 对账后把精确绑定闭进工具扩展。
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

/** 本工具在求值时仍从运行配置取的宿主事件出口。 */
export interface ImageGenerationHostConfig {
  /**
   * 宿主可见事件的出口（`ToolSuiteConfig.events`）。**由组合根给，本包不造。**
   *
   * 不给即生成的图不发那张卡——工具照跑、字节照落、返回值照给模型，只是没人看。
   * 那是**明确的降级**（命令行今天就不给），不是错误：`preview.seam` 那条样板的形态。
   */
  readonly events?: AgentEventSink | undefined;
}

/**
 * 交给 `ToolSuiteConfig.toolExtensions` 的那一条。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：factory 已闭包 owner 的精确绑定，扩展
 * 求值时再取本轮 `RunContext.signal` 与事件出口；缺少绑定就返回空表。
 *
 * **本包没有 `register.ts`，因为它没有一处进程级注册**：它写的那张结果卡自带封存的
 * `modelProjection: none` 与描述符，不需要投影器（生成的结果以工具返回值进历史，
 * 「模型可见即已记录」由那条路保证）、不挂任何运行拦截器。别的插件包
 * 有那份文件是因为它们真的要往全局表里挂东西；这里造一个空的只会让下一个人以为
 * 「插件都得有个 register」，然后照着抄一个同样空的出来。
 *
 * ## 事件出口顺着**同一份配置**取，不另开一个参数
 *
 * 这条工具扩展本来就拿得到 `config.events`。做成第二个 factory 参数的话，
 * 组合根就得在装配之外再记一次
 * 「这次运行的事件发到哪」——于是同一个问题有了两个答案，而不一致的那天没有任何一处会红。
 * `@topos/plugin-work` 与 `@topos/plugin-artifact` 取的是同一个字段。
 *
 * **一件都装不上是合法状态**：用户没为这一块指派模型时，这里返回空表。
 * 装一条问了必然失败的路比没有更糟——模型会反复重试直到把步数耗光。
 */
export function imageGenerationToolExtension(
  binding: PluginResolvedModelBinding | undefined,
  peersOf?: (userId: string) => PluginPeerAccess | undefined,
): ToolExtension {
  return ({ config, run }): readonly Tool[] => {
    if (binding === undefined) {
      return [];
    }
    const generate = createImageGenerator(binding.profile, binding.apiKey, {
      fetchImpl: fetch,
      signal: run.signal,
    });
    return [createGenerateTool(generate, outletsOf(run, config, peersOf))];
  };
}

/**
 * 落盘之后交给谁：事件出口取自运行配置；会话日志与资料库取自本次运行（`RunContext.session`
 * 是必填字段，两个组合根都给）。资料库那一路只认按本插件这一代签发的对等调用端口
 * （`plugin.ts` 从用户作用域取得），没有就不接——那是可选依赖的明确降级。
 */
function outletsOf(
  run: RunContext,
  config: unknown,
  peersOf: ((userId: string) => PluginPeerAccess | undefined) | undefined,
): GenerateOutlets {
  const events = (config as ImageGenerationHostConfig).events;
  const session = run.session;
  const peers = peersOf?.(session.workspace.userId);
  return {
    runId: run.runId,
    signal: run.signal,
    emit: events,
    record: (event) => session.log.append([event]),
    ...(peers === undefined
      ? {}
      : {
          deliver: createImageDelivery(peers, {
            workspaceId: session.workspace.workspaceId,
            sessionId: session.sessionId,
            runId: run.runId,
          }),
        }),
  };
}

/** 独立的参考图绑定，不由文生图就绪推断编辑能力。 */
export function imageEditToolExtension(
  binding: PluginResolvedModelBinding | undefined,
  peersOf?: (userId: string) => PluginPeerAccess | undefined,
): ToolExtension {
  return ({ config, run }) =>
    binding === undefined || !canEdit(binding)
      ? []
      : [
          createEditTool(
            createImageEditor(binding, { fetchImpl: fetch, signal: run.signal }),
            outletsOf(run, config, peersOf),
          ),
        ];
}
