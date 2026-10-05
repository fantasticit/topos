import type { WorkConfig } from './runtime.js';

export type WorkCoordinationContribution = Required<Pick<WorkConfig, 'assignees' | 'gate'>>;

export class WorkCoordinationContributionError extends Error {
  readonly code = 'WORK_COORDINATION_CONTRIBUTION_INVALID';

  constructor() {
    super('Work 协调贡献缺少 owner 基础快照、字段冲突或含有未授权字段。');
    this.name = 'WorkCoordinationContributionError';
  }
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** 只允许 Team 往 Work owner 的基础口袋加入 assignees/gate。 */
export function mergeWorkCoordinationContribution(
  ownerBase: unknown,
  contribution: WorkCoordinationContribution,
): WorkConfig {
  const base = recordOf(ownerBase);
  const addition = recordOf(contribution);
  const baseKeys = base === undefined ? [] : Object.keys(base);
  const additionKeys = addition === undefined ? [] : Object.keys(addition);
  if (
    base === undefined ||
    typeof base.lifecycleId !== 'string' ||
    base.lifecycleId.length === 0 ||
    baseKeys.some((key) => key !== 'lifecycleId') ||
    addition === undefined ||
    additionKeys.length !== 2 ||
    !additionKeys.includes('assignees') ||
    !additionKeys.includes('gate') ||
    Object.hasOwn(base, 'assignees') ||
    Object.hasOwn(base, 'gate')
  ) {
    throw new WorkCoordinationContributionError();
  }
  return {
    lifecycleId: base.lifecycleId,
    assignees: contribution.assignees,
    gate: contribution.gate,
  };
}
