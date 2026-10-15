import type { ToolInputSchema } from '@topos/core';

import type { WorkAssignee, WorkItem, WorkOperation, WorkStore } from './types.js';

export interface WorkAssigneeContribution {
  readonly name: string;
  readonly description: string;
  readonly properties?: ToolInputSchema['properties'] | undefined;
  parse(input: unknown): WorkAssignee | null;
  fallback?(): WorkAssignee | undefined;
}

export type WorkOperationGate = (
  operation: WorkOperation,
  items: readonly WorkItem[],
) => { readonly code: string; readonly message: string } | undefined;

export interface WorkToolsOptions {
  readonly store: WorkStore;
  /** 本轮真实已登记的派发键；没有执行体的分支不得进入模型 schema。 */
  readonly registeredAssignees?: readonly string[] | undefined;
  readonly assignees?: readonly WorkAssigneeContribution[] | undefined;
  readonly gate?: WorkOperationGate | undefined;
}
