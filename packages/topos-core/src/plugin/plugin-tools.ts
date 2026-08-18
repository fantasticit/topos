import type { Tool, ToolInputSchema, ToolResult } from '../tools/types.js';

import type { PluginManifest } from './types.js';

/**
 * 清单里的工具声明 → 模型工具表里的 `Tool`。
 *
 * **名字与描述原样进去**：那是插件作者写给模型看的东西，宿主不改写也不包装——
 * 包装一层"来自插件 X 的"只会让模型据一段我们编的话去决定调不调它。
 *
 * 工具自己**不认识进程**：怎么把这次调用送出去（一次一进程、走哪个 runner、
 * 什么环境）是装配点的事，这里只留一个 `call`。
 */
export interface PluginToolsOptions {
  readonly manifest: PluginManifest;
  readonly call: (name: string, input: unknown) => Promise<ToolResult>;
}

export function createPluginTools(options: PluginToolsOptions): readonly Tool[] {
  return (options.manifest.tools ?? []).map((declared) => ({
    name: declared.name,
    description: declared.description,
    /*
     * 形状**原样透传**：入参 schema 由插件自己定，宿主不解释也不校验——校验意味着
     * 我们得先有一套"合法 schema 长什么样"的定义，而那是端点的事，不是运行时的事。
     */
    inputSchema: declared.inputSchema as unknown as ToolInputSchema,
    async execute(input: unknown): Promise<ToolResult> {
      return options.call(declared.name, input);
    },
  }));
}
