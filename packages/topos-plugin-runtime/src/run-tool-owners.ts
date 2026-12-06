/**
 * **运行期工具的归属账。**
 *
 * 运行附件可以在运行期往配置里加工具扩展（名字随运行而定的工具），这些工具不经注册面，没有
 * 归属章。这里在每个附件挂上之后找出它**新加**的那几个扩展，换成一层记账的包装：扩展每产出一件
 * 工具，就把这个工具对象记在附件所属插件名下。
 *
 *  - 只记对象身份，不改写工具对象：插件自己按对象身份记账的表（审批、边界、终裁）照常可用；
 *  - 附件之前就在配置里的扩展不归它，后来的附件原样带着前面的包装，不会把归属改记到自己名下；
 *  - 同一个对象先记先得，不被后来者覆盖。
 *
 * 这份账只回答「这件工具是哪个插件的运行附件产出的」，开放与否由读账的一方按所有者清单判。
 */
import type { AgentConfig, Tool, ToolExtension } from '@topos/core';

type RunConfig = Readonly<Partial<AgentConfig>>;

export interface RunToolOwnerLedger {
  /** 这件工具对象由哪个插件的运行附件产出；不是运行附件产出的即 `undefined`。 */
  ownerOf(tool: Tool): string | undefined;
  /** 附件挂上之后调用：把它相对 `before` 新加的工具扩展换成记账包装。 */
  record(before: RunConfig, after: RunConfig, pluginId: string): RunConfig;
}

export function createRunToolOwnerLedger(): RunToolOwnerLedger {
  const owners = new WeakMap<Tool, string>();
  const recorded =
    (extension: ToolExtension, pluginId: string): ToolExtension =>
    (context) => {
      const tools = extension(context);
      for (const tool of tools) {
        if (!owners.has(tool)) {
          owners.set(tool, pluginId);
        }
      }
      return tools;
    };
  return {
    ownerOf: (tool) => owners.get(tool),
    record(before, after, pluginId) {
      const previous = new Set(before.toolExtensions ?? []);
      const extensions = after.toolExtensions ?? [];
      if (extensions.every((extension) => previous.has(extension))) {
        return after;
      }
      return Object.freeze({
        ...after,
        toolExtensions: Object.freeze(
          extensions.map((extension) =>
            previous.has(extension) ? extension : recorded(extension, pluginId),
          ),
        ),
      });
    },
  };
}
