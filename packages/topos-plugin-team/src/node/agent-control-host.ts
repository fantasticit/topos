import type { ProcessContext, WorkspaceContext } from '@topos/core';

/** 团队插件控制面只依赖运行时平台的稳定上下文，不认识任何具体宿主实现。 */
export interface TeamControlHost {
  readonly process: ProcessContext;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly selectedWorkspaceId?: string;
  workspaceOf(id: string): Promise<WorkspaceContext>;
}
