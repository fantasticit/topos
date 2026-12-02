/**
 * **会话上下文贡献**：一句点名了执行方的输入交出去之前，平台问一遍已启用的贡献者「这一句要带
 * 什么上下文」，把收齐的片段随 {@link PluginSessionInput.context} 只交给被点名的执行方。
 *
 * 平台只负责四件事：只问已启用、正在运行的那一代；每个贡献者有时限与大小上限；任一贡献者
 * 失败（抛错、超时、超限、形状不对）只丢它那一份并记诊断，不拦这一句；片段的正文与来源标签
 * 原样转交，平台不解释、不包装。
 *
 * 贡献者只读写自己的数据：平台交给它的是会话地址、这一句原文、工作区上下文与它自己声明过的
 * 辅助模型槽，不交会话日志之外的任何别人的东西。
 */
import type { WorkspaceContext } from '@topos/core';

import type { PluginAuxiliaryModelAccess } from './run-contribution.js';

/** 单个片段正文的上限（UTF-8 字节）。超过即整份丢弃并记诊断，不截断。 */
export const PLUGIN_SESSION_CONTEXT_MAX_BYTES = 32 * 1024;

/** 单个贡献者的时限；超时即丢弃它这一份并记诊断，这一句照常交出。 */
export const PLUGIN_SESSION_CONTEXT_TIMEOUT_MS = 5000;

/** 交给执行方的一份上下文：正文与来源标签，平台原样转交。 */
export interface PluginSessionContextFragment {
  readonly label: string;
  readonly text: string;
}

export interface PluginSessionContextRequest {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  /** 这一句的原文。 */
  readonly text: string;
  /** 平台时限或调用方取消时中止。 */
  readonly signal: AbortSignal;
  /** 本贡献声明过（`auxiliaryModelSlots`）且属于本插件的辅助模型端口；未配置时取不到。 */
  readonly auxiliaryModels?: PluginAuxiliaryModelAccess | undefined;
}

export interface PluginSessionContextContribution {
  /** 本贡献要用到的本插件辅助模型槽（与运行贡献同一判据）。 */
  readonly auxiliaryModelSlots?: readonly string[] | undefined;
  /** 不带上下文即返回 `undefined`。 */
  contribute(
    request: PluginSessionContextRequest,
  ): Promise<PluginSessionContextFragment | undefined> | PluginSessionContextFragment | undefined;
}

export function sessionContextContribution(
  contribution: PluginSessionContextContribution,
): PluginSessionContextContribution {
  return Object.freeze(contribution);
}
