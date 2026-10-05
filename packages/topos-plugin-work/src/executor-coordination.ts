import type { WorkAssigneeContribution, WorkOperationGate } from './tool-contract.js';

export interface WorkExecutorCoordination {
  readonly assignees?: readonly WorkAssigneeContribution[] | undefined;
  readonly gate?: WorkOperationGate | undefined;
}

export interface OwnedWorkExecutorCoordination {
  readonly pluginId: string;
  readonly coordination: unknown;
  readonly assertActive: () => void;
}

export class WorkExecutorCoordinationError extends Error {
  readonly code = 'WORK_EXECUTOR_COORDINATION_INVALID';

  constructor(readonly pluginId: string) {
    super(`插件 ${pluginId} 创建了无效或冲突的工作项协调贡献。`);
    this.name = 'WorkExecutorCoordinationError';
  }
}

function validAssignee(value: unknown, names: Set<string>): value is WorkAssigneeContribution {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'name' in value &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    'description' in value &&
    typeof value.description === 'string' &&
    'parse' in value &&
    typeof value.parse === 'function' &&
    (!('fallback' in value) ||
      value.fallback === undefined ||
      typeof value.fallback === 'function') &&
    (!('properties' in value) ||
      value.properties === undefined ||
      (typeof value.properties === 'object' &&
        value.properties !== null &&
        !Array.isArray(value.properties))) &&
    !names.has(value.name)
  );
}

function coordinationOf(owner: OwnedWorkExecutorCoordination): WorkExecutorCoordination {
  if (
    typeof owner.coordination !== 'object' ||
    owner.coordination === null ||
    Array.isArray(owner.coordination)
  ) {
    throw new WorkExecutorCoordinationError(owner.pluginId);
  }
  return owner.coordination as WorkExecutorCoordination;
}

/** Provider 顺序就是 slot 顺序；gate 同序短路，不能让后一个否决覆盖前一个。 */
export function aggregateWorkExecutorCoordination(
  contributions: readonly OwnedWorkExecutorCoordination[],
): WorkExecutorCoordination | undefined {
  const names = new Set<string>();
  const assignees: WorkAssigneeContribution[] = [];
  const gates: WorkOperationGate[] = [];
  for (const owner of contributions) {
    const coordination = coordinationOf(owner);
    if (
      (coordination.assignees !== undefined && !Array.isArray(coordination.assignees)) ||
      (coordination.gate !== undefined && typeof coordination.gate !== 'function')
    ) {
      throw new WorkExecutorCoordinationError(owner.pluginId);
    }
    for (const one of coordination.assignees ?? []) {
      if (!validAssignee(one, names)) {
        throw new WorkExecutorCoordinationError(owner.pluginId);
      }
      names.add(one.name);
      assignees.push(
        Object.freeze({
          name: one.name,
          description: one.description,
          ...(one.properties === undefined ? {} : { properties: one.properties }),
          parse(input: unknown) {
            owner.assertActive();
            const parsed = one.parse(input);
            owner.assertActive();
            return parsed;
          },
          ...(one.fallback === undefined
            ? {}
            : {
                fallback() {
                  owner.assertActive();
                  const fallback = one.fallback?.();
                  owner.assertActive();
                  return fallback;
                },
              }),
        }),
      );
    }
    if (coordination.gate !== undefined) {
      const gate = coordination.gate;
      gates.push((operation, items) => {
        owner.assertActive();
        const verdict = gate(operation, items);
        owner.assertActive();
        return verdict;
      });
    }
  }
  if (assignees.length === 0 && gates.length === 0) {
    return undefined;
  }
  return Object.freeze({
    ...(assignees.length === 0 ? {} : { assignees: Object.freeze(assignees) }),
    ...(gates.length === 0
      ? {}
      : {
          gate: ((operation, items) => {
            for (const gate of gates) {
              const verdict = gate(operation, items);
              if (verdict !== undefined) {
                return verdict;
              }
            }
            return undefined;
          }) satisfies WorkOperationGate,
        }),
  });
}
