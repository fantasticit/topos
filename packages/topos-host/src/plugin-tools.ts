import path from 'node:path';

import { callPluginTool, createPluginTools, type Tool } from '@topos/core';
import type { ProcessRunner } from '@topos/core';

import type { DiscoveredPlugin } from './plugins.js';

/** 一次插件调用最多跑多久。识别一张图要好几秒，但没有理由跑上一分钟。 */
const PLUGIN_TOOL_TIMEOUT_MS = 60_000;

/** 宿主自带的那个插件。**只有它拿得到模型凭据**，理由见 `pluginEnvFor`。 */
const BUNDLED_VISION_ID = '@topos/plugin-vision';

export interface PluginToolsContext {
  readonly runner: ProcessRunner;
  /** 子进程的工作目录：工作区根。插件按相对路径读文件，边界判定它自己也要做一次。 */
  readonly cwd: string;
  /** 基础环境表。**逐条给，不继承宿主**（`topos-sandbox` D10）。 */
  readonly env: Readonly<Record<string, string>>;
  readonly vision?:
    { readonly profile: { baseUrl: string; model: string }; readonly apiKey: string } | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * 启用的插件贡献的工具。
 *
 * **没启用就一个都不装**：用户没点头，模型的工具表里不该多出一条——那条路一旦被调用，
 * 就是一次他没同意的外部执行。
 */
export function pluginToolsOf(
  plugins: readonly DiscoveredPlugin[],
  context: PluginToolsContext,
): readonly Tool[] {
  return plugins
    .filter((one) => one.enabled && one.manifest !== undefined)
    .flatMap((one) =>
      createPluginTools({
        manifest: one.manifest!,
        call: (name, input) =>
          callPluginTool(
            {
              plugin: { manifest: one.manifest!, root: one.root, policy: undefined as never },
              runner: context.runner,
              cwd: context.cwd,
              env: pluginEnvFor(one.id, context.env, context.vision),
              timeoutMs: PLUGIN_TOOL_TIMEOUT_MS,
              ...(context.signal === undefined ? {} : { signal: context.signal }),
            },
            name,
            input,
          ),
      }),
    );
}

/**
 * 这个插件跑起来时的环境表。
 *
 * **模型凭据只给自带的那个视觉插件**，而且只在用户真的指定了视觉模型时才给。
 * 第三方插件一律拿不到——把端点与密钥交出去等于把"以你的名义花钱、以你的名义外发"
 * 这件事默认同意了，而清单里那句 `network` 声明说的只是"我要出网"，不是"给我你的密钥"。
 *
 * 自带的那个是例外，理由是它**就是宿主的一部分**：用户在设置里指定视觉模型，
 * 指的正是"让它拿这个端点去看图"。
 */
export function pluginEnvFor(
  pluginId: string,
  base: Readonly<Record<string, string>>,
  vision: PluginToolsContext['vision'],
): Record<string, string> {
  if (pluginId !== BUNDLED_VISION_ID || vision === undefined) {
    return { ...base };
  }
  return {
    ...base,
    TOPOS_VISION_BASE_URL: vision.profile.baseUrl,
    TOPOS_VISION_MODEL: vision.profile.model,
    TOPOS_VISION_API_KEY: vision.apiKey,
  };
}

/** 插件入口的绝对路径。起进程时用。 */
export function pluginEntryPath(plugin: DiscoveredPlugin): string {
  return path.join(plugin.root, plugin.manifest?.entry ?? 'index.mjs');
}
