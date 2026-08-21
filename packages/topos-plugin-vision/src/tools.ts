/**
 * 两件工具的**装配**：端口有哪个方法，就装哪一件。
 *
 * ## 「端口有方法」是唯一判据，没有第二个开关
 *
 * 不设 `enableGenerate: boolean` 这类标志。多一个开关就多一种自相矛盾的配置
 * （`enableGenerate: true` 而端口没有 `generate`），而那种配置的现象是：提示词教模型用
 * `image_generate`、工具表里却没有它，或者反过来。两件事必须由**同一个事实**决定，
 * 那个事实就是「组合根到底给没给这个方法」。
 *
 * 提示词标志走的是同一条（`runtime.ts` 的 `visionPromptFlags`），因此工具面与提示词面
 * 不可能分岔——它们读的是同一个 `port`。
 *
 * ## 一件都装不上是合法状态
 *
 * 用户没配视觉、也没配生图时，`createVisionTools` 返回空表。这不是错误：现役那条
 * 「没配就不装 `image_describe`」的纪律说的正是这个——装一条问了必然失败的路，
 * 模型会反复重试直到把步数耗光。
 */
import type { AgentEventSink, Tool } from '@topos/core';

import { createDescribeTool } from './describe.js';
import { createGenerateTool } from './generate.js';
import type { VisionPort } from './types.js';

export interface VisionToolsOptions {
  readonly port: VisionPort;
  /**
   * 宿主可见事件的出口。**只有生图用得上**：画完的图要在转录里留一张卡
   * （`events.ts`），看图的结果本来就以工具返回值进模型历史、也进转录的工具卡。
   *
   * 不给即那张卡不发。这是降级不是错误——判据同 `port`：给了才有，没给就没有。
   */
  readonly events?: AgentEventSink | undefined;
}

/** 按端口的能力造工具。**顺序固定**：看图在前、生图在后。 */
export function createVisionTools(options: VisionToolsOptions): readonly Tool[] {
  const { describe, generate } = options.port;
  const tools: Tool[] = [];
  if (describe !== undefined) {
    tools.push(createDescribeTool(describe));
  }
  if (generate !== undefined) {
    tools.push(createGenerateTool(generate, options.events));
  }
  return tools;
}
