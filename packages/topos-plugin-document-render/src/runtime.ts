/**
 * 文档渲染接进一次运行的那两样：运行贡献（申请平台资源、按状态决定装不装）与工具贡献。
 *
 * **没有提示词节**：工具在就有它自己的描述，不在就一个字都不提（「文本条件与事实同条件」）；
 * 用户该怎么补 LibreOffice 由「插件」页卡片说，不由每轮都发的系统提示词说。
 */
import type { Tool, ToolExtension } from '@topos/core';
import {
  runContribution,
  type DocumentRenderAccess,
  type PluginRunContribution,
} from '@topos/plugin-node-api';

import { createRenderDocumentTool } from './tool.js';

/** 本包在 `AgentConfig.extensions` 里的键。 */
export const DOCUMENT_RENDER_CONFIG_KEY = 'topos.document-render';

interface DocumentRenderRunConfig {
  readonly access: DocumentRenderAccess;
}

function runConfigOf(value: unknown): DocumentRenderRunConfig | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const access = (value as { readonly access?: unknown }).access;
  return typeof access === 'object' && access !== null
    ? { access: access as DocumentRenderAccess }
    : undefined;
}

/**
 * 申请平台资源；拿不到或状态不可用时什么都不交（于是工具表上没有它）。
 * 状态由平台资源自己带短 TTL 缓存，这里每轮问一次不会起进程。
 */
export function documentRenderRunContribution(): PluginRunContribution {
  return runContribution({
    platformNeeds: { documentRender: true },
    async materialize(context) {
      const access = context.documentRender;
      if (access === undefined || !(await access.status()).available) {
        return {};
      }
      return { extensions: { [DOCUMENT_RENDER_CONFIG_KEY]: Object.freeze({ access }) } };
    },
  });
}

/** 配置口袋里有平台资源才装那一件工具；**一件都装不上是合法状态**。 */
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
