/**
 * 工具审批规则访问（协议 1.17 起）：插件列出并撤销由自己清单所声明工具的审批卡产生的审批规则。
 *
 * 归属只看规则的来源工具名是否在调用方清单的 `declares.tools[].id` 里；来源不明的规则（手工新建、
 * 复制与提升得到的、本端口之前建的）不归任何插件。端口挂在 `PluginControlContext.toolApprovals`，
 * 清单须声明 `declares.toolApprovalAccess`，否则平台不签发。撤销只会收紧授权。
 */
import type { ApprovalMatcher } from '@topos/core';

/** 一条由本插件工具的审批卡产生、当前仍生效的审批规则。 */
export interface PluginToolApprovalRule {
  /** 不透明句柄，只用于 `revoke`；不要解析。 */
  readonly id: string;
  readonly effect: 'allow' | 'deny';
  readonly scope: 'user' | 'workspace' | 'session';
  /** 规则的匹配目标，原样。 */
  readonly matcher: ApprovalMatcher;
  /** 产生它的那件工具。 */
  readonly toolName: string;
  readonly createdAt: string;
  /** 工作区与任务范围的规则有；用户级规则没有。 */
  readonly workspace?: { readonly id: string; readonly name: string } | undefined;
  /** 只有任务范围的规则有；任务还没有标题时 `title` 缺省。 */
  readonly session?: { readonly id: string; readonly title?: string | undefined } | undefined;
}

export interface PluginToolApprovalAccess {
  /**
   * 当前用户名下、来源是本插件清单所声明工具、且仍生效的全部规则：用户级、各可见工作区，
   * 以及这些工作区里未归档任务的任务范围规则。停用的规则不列。
   */
  list(): Promise<readonly PluginToolApprovalRule[]>;
  /** 撤销其中一条；不是本插件工具产生的、或已不存在的，答 `false` 且不改动任何规则。 */
  revoke(id: string): Promise<boolean>;
}
