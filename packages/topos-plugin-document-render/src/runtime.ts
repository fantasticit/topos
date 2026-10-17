/**
 * 文档渲染接进一次运行的那两样：运行贡献（问自己的渲染器、按状态决定装不装）与工具贡献。
 *
 * **没有提示词节**：工具在就有它自己的描述，不在就一个字都不提（「文本条件与事实同条件」）；
 * 用户该怎么补 LibreOffice 由「插件」页卡片说（就绪自报，见 `readiness.ts`），不由每轮都发的
 * 系统提示词说。
 */
import type { Tool, ToolExtension } from '@topos/core';
import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';

import type { RendererSource } from './renderer-source.js';
import { createRenderDocumentTool, type RenderAccess } from './tool.js';

/** 本包在 `AgentConfig.extensions` 与用户级 `config.json` 里的键。 */
export const DOCUMENT_RENDER_CONFIG_KEY = 'topos.document-render';

interface DocumentRenderRunConfig {
  readonly access: RenderAccess;
}

function runConfigOf(value: unknown): DocumentRenderRunConfig | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const access = (value as { readonly access?: unknown }).access;
  return typeof access === 'object' && access !== null
    ? { access: access as RenderAccess }
    : undefined;
}

/**
 * 问本插件为这个进程上下文造的那个渲染器；不可用时什么都不交（于是工具表上没有它）。
 * 状态由渲染器自己带短 TTL 缓存，这里每轮问一次不会起进程。
 */
export function documentRenderRunContribution(renderers: RendererSource): PluginRunContribution {
  return runContribution({
    async materialize(context) {
      const renderer = renderers.of(context.workspace.process);
      if (!(await renderer.status()).available) {
        return {};
      }
      return {
        extensions: { [DOCUMENT_RENDER_CONFIG_KEY]: Object.freeze({ access: renderer }) },
      };
    },
  });
}

/** 配置口袋里有渲染器才装那一件工具；**一件都装不上是合法状态**。 */
export function documentRenderToolExtension(): ToolExtension {
  return ({ run, config, knownToolNames }): readonly Tool[] => {
    const own = runConfigOf(config.extensions?.[DOCUMENT_RENDER_CONFIG_KEY]);
    return own === undefined
      ? []
      : [
          createRenderDocumentTool(own.access, run.signal, () =>
            knownToolNames().includes('image_describe'),
          ),
        ];
  };
}
