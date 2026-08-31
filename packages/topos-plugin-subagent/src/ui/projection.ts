import type { UiProjectionContext, UiRowMutation } from '@topos/ui-extension';
import { expertIdentityOf } from './agent-identity.js';

export const owner = '@topos/plugin-subagent';
export interface ExecutionView {
  readonly id: string;
  readonly workId: string;
  readonly preview: string;
  readonly workTitle?: string | undefined;
  readonly status?: string | undefined;
  readonly name?: string | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  readonly reason?: string | undefined;
  readonly frozen: boolean;
  readonly sourceCallId?: string | undefined;
}

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

function merge(
  existing: ExecutionView | undefined,
  event: Readonly<Record<string, unknown>>,
): ExecutionView {
  const workId = String(event.id);
  const base: ExecutionView = {
    id: `${owner}:execution:${workId}`,
    workId,
    preview: existing?.preview ?? '',
    frozen: existing?.frozen ?? false,
    ...existing,
    parentId: stringOf(event.parentId) ?? existing?.parentId,
  };
  if (event.type === 'subagent.started') {
    const settled = base.status !== undefined && base.status !== 'running';
    return {
      ...base,
      name: stringOf(event.expert) ?? base.name,
      sourceCallId: stringOf(event.sourceCallId) ?? base.sourceCallId,
      workTitle: stringOf(event.task) ?? base.workTitle,
      preview: settled ? base.preview : (stringOf(event.task) ?? base.preview),
      status: base.status ?? 'running',
    };
  }
  if (event.type === 'subagent.status') {
    const reason = stringOf(event.reason) ?? base.reason;
    return {
      ...base,
      status: stringOf(event.status) ?? base.status,
      ...(reason === undefined ? {} : { reason }),
    };
  }
  return {
    ...base,
    preview: stringOf(event.summary) || base.preview,
    status: stringOf(event.status) ?? base.status,
    locator: stringOf(event.locator) ?? base.locator,
  };
}

export function projectSubagent(
  event: Readonly<Record<string, unknown>>,
  context: UiProjectionContext,
): readonly UiRowMutation[] {
  if (
    !['subagent.started', 'subagent.status', 'subagent.report'].includes(String(event.type)) ||
    typeof event.id !== 'string' ||
    event.id === ''
  ) {
    return [];
  }
  const id = `${owner}:execution:${event.id}`;
  const previous = context.ownedRows.find((row) => row.id === id)?.payload as
    ExecutionView | undefined;
  const merged = merge(previous, event);
  const view = { ...merged, frozen: merged.status !== undefined && merged.status !== 'running' };
  const identity = expertIdentityOf(view.name ?? '');
  return [
    {
      op: 'upsert',
      row: {
        id,
        kind: 'extension',
        text: view.preview,
        payload: view,
        status: view.status,
        name: view.name,
        frozen: view.frozen,
        references: [
          ...(view.sourceCallId === undefined
            ? []
            : [{ namespace: 'tool-call', key: view.sourceCallId, label: view.preview }]),
          { namespace: 'workTitle', key: event.id, label: view.workTitle ?? '' },
          { namespace: 'expertName', key: event.id, label: identity.label },
        ],
        activity: {
          agent: view.name,
          kind: 'subagent',
          title: view.workTitle ?? view.preview,
          label: identity.label || '子代理',
          status: view.status,
          tone: identity.tone,
          icon: identity.icon,
        },
        displayIdentity: { namespace: 'work-item', key: event.id, priority: 10 },
      },
    },
  ];
}
