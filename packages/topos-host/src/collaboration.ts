import {
  listSessionIds,
  openSessionLog,
  type SessionEvent,
  type SessionLog,
  type StoredRecord,
  type WorkspaceContext,
} from '@topos/core';
import { childSessionIdOf } from '@topos/plugin-subagent';
import { subagentParamsOf } from '@topos/plugin-subagent';
import { memberSessionIdOf, type TeamMemberDisplay } from '@topos/plugin-team';
import type { WorkItem } from '@topos/plugin-work';

import {
  COLLABORATION_INBOX_CANCELLED_EVENT,
  COLLABORATION_INBOX_EVENT,
  type CollaborationBroker,
} from './collaboration-broker.js';
import {
  COLLABORATION_DELIVERY_EVENT,
  COLLABORATION_MESSAGE_EVENT,
  collaborationHistoryOf,
  collaborationMessageStatusOf,
  collaborationRepliesOf,
} from './collaboration-history.js';

export {
  COLLABORATION_DELIVERY_EVENT,
  COLLABORATION_MESSAGE_EVENT,
  collaborationHistoryOf,
  collaborationMessageStatusOf,
  collaborationRepliesOf,
} from './collaboration-history.js';

export type CollaborationParticipant =
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'root'; readonly id: string; readonly sessionId: string }
  | {
      readonly kind: 'subagent';
      readonly id: string;
      readonly sessionId: string;
      readonly expert?: string | undefined;
    }
  | {
      readonly kind: 'member';
      readonly id: string;
      readonly sessionId: string;
      readonly workId?: string | undefined;
      readonly expert?: string | undefined;
      readonly displayName?: string | undefined;
    };

export interface CollaborationMessage {
  readonly id: string;
  readonly sessionId: string;
  readonly runId?: string | undefined;
  readonly from: CollaborationParticipant;
  readonly to: readonly Exclude<CollaborationParticipant, { readonly kind: 'user' }>[];
  readonly body: string;
  readonly intent?: CollaborationIntent | undefined;
  readonly createdAt: number;
  readonly status:
    'queued' | 'delivered' | 'consumed' | 'replied' | 'completed-without-reply' | 'failed';
}

export const COLLABORATION_INTENTS = [
  'adjust',
  'context',
  'progress',
  'explain',
  'redirect',
  'coordinate',
] as const;
export type CollaborationIntent = (typeof COLLABORATION_INTENTS)[number];

const INTENT_LABELS: Readonly<Record<CollaborationIntent, string>> = {
  adjust: '调整任务',
  context: '补充资料',
  progress: '请求阶段报告',
  explain: '请求解释',
  redirect: '停止当前方向',
  coordinate: '协作指令',
};

export function interventionModelTextOf(intent: CollaborationIntent, body: string): string {
  return [
    `【运行干预 · ${INTENT_LABELS[intent]}】`,
    body,
    '',
    '请先判断这条干预是否与当前任务一致。',
    '若采纳，说明将如何调整后续执行，并立即按新约束继续。',
    '若冲突、无法执行或已来不及影响本次结果，明确说明原因，不要默默忽略。',
  ].join('\n');
}

interface DeliverInput extends Omit<CollaborationMessage, 'status'> {
  readonly ledger: Pick<SessionLog, 'append'> & Partial<Pick<SessionLog, 'records'>>;
  readonly recipients: ReadonlyMap<string, () => boolean | Promise<boolean>>;
}

function messagePayload(input: DeliverInput): Readonly<Record<string, unknown>> {
  return {
    id: input.id,
    sessionId: input.sessionId,
    ...(input.runId === undefined ? {} : { runId: input.runId }),
    from: input.from,
    to: input.to,
    body: input.body,
    ...(input.intent === undefined ? {} : { intent: input.intent }),
    createdAt: input.createdAt,
    status: 'queued',
  };
}

export async function deliverCollaborationMessage(
  input: DeliverInput,
): Promise<CollaborationMessage> {
  const existing =
    input.ledger.records === undefined
      ? undefined
      : collaborationHistoryOf(await input.ledger.records()).find(
          (message) => message.id === input.id,
        );
  if (existing !== undefined && !sameMessage(existing, input)) {
    throw new Error('同一消息标识对应了不同的协作消息。');
  }
  if (existing !== undefined && existing.status !== 'queued') {
    return existing;
  }
  const queued = messagePayload(input);
  if (existing === undefined) {
    await input.ledger.append([
      {
        type: 'extension',
        extType: COLLABORATION_MESSAGE_EVENT,
        payload: queued,
        at: input.createdAt,
      },
    ]);
  }
  let status: CollaborationMessage['status'] = 'queued';
  try {
    for (const target of input.to) {
      const recipient = input.recipients.get(target.sessionId);
      if (recipient === undefined || !(await recipient())) {
        throw new Error(`接收者 ${target.id} 当前不可投递。`);
      }
    }
  } catch {
    status = 'failed';
  }
  await input.ledger.append([
    {
      type: 'extension',
      extType: COLLABORATION_DELIVERY_EVENT,
      payload: { messageId: input.id, status },
      at: input.createdAt,
    },
  ]);
  return {
    id: input.id,
    sessionId: input.sessionId,
    ...(input.runId === undefined ? {} : { runId: input.runId }),
    from: input.from,
    to: input.to,
    body: input.body,
    createdAt: input.createdAt,
    status,
  };
}

function sameMessage(existing: CollaborationMessage, input: DeliverInput): boolean {
  return (
    existing.sessionId === input.sessionId &&
    existing.runId === input.runId &&
    existing.body === input.body &&
    existing.intent === input.intent &&
    JSON.stringify(existing.from) === JSON.stringify(input.from) &&
    JSON.stringify(existing.to) === JSON.stringify(input.to)
  );
}

export function participantOfDerivedSession(
  sessionId: string,
  parentSessionId: string,
):
  | Exclude<CollaborationParticipant, { readonly kind: 'user' } | { readonly kind: 'root' }>
  | undefined {
  const subPrefix = childSessionIdOf(parentSessionId, '');
  const memberPrefix = memberSessionIdOf(parentSessionId, '', '').slice(0, -1);
  if (sessionId.startsWith(subPrefix)) {
    const id = sessionId.slice(subPrefix.length);
    if (id !== '' && !isNested(id)) {
      return { kind: 'subagent', id, sessionId };
    }
  }
  if (sessionId.startsWith(memberPrefix)) {
    const id = sessionId.slice(memberPrefix.length);
    if (id !== '' && !isNested(id)) {
      return { kind: 'member', id, sessionId };
    }
  }
  return undefined;
}

function isNested(tail: string): boolean {
  return (
    tail.includes(childSessionIdOf('', '')) ||
    tail.includes(memberSessionIdOf('', '', '').slice(0, -1))
  );
}

export function collaborationParticipantStatusOf(
  records: readonly StoredRecord<SessionEvent>[],
): 'active' | 'ended' {
  let lastStarted = 0;
  let lastSettled = 0;
  for (const record of records) {
    if (record.value.type === 'run.model') {
      lastStarted = record.seq;
    } else if (record.value.type === 'run.settled') {
      lastSettled = record.seq;
    }
  }
  return lastSettled > 0 && lastSettled >= lastStarted ? 'ended' : 'active';
}

export interface CollaborationParticipantView {
  readonly participant: Exclude<CollaborationParticipant, { readonly kind: 'user' }>;
  readonly status: 'active' | 'ended';
}

export function enrichTeamMemberParticipants(
  participants: readonly CollaborationParticipantView[],
  parentSessionId: string,
  members: readonly TeamMemberDisplay[],
): readonly CollaborationParticipantView[] {
  return participants.map((row) => {
    if (row.participant.kind !== 'member') {
      return row;
    }
    const member = members.find((candidate) =>
      row.participant.sessionId.startsWith(memberSessionIdOf(parentSessionId, candidate.name, '')),
    );
    return member === undefined
      ? row
      : {
          ...row,
          participant: {
            ...row.participant,
            id: member.name,
            expert: member.expert,
            displayName: member.displayName,
          },
        };
  });
}

export function enrichSubagentParticipants(
  participants: readonly CollaborationParticipantView[],
  items: readonly WorkItem[],
): readonly CollaborationParticipantView[] {
  const experts = new Map(
    items.flatMap((item) => {
      const params = subagentParamsOf(item.assignee);
      return params === undefined ? [] : [[item.id, params.expert] as const];
    }),
  );
  return participants.map((row) => {
    if (row.participant.kind !== 'subagent') {
      return row;
    }
    const expert = experts.get(row.participant.id);
    return expert === undefined ? row : { ...row, participant: { ...row.participant, expert } };
  });
}

export async function listCollaborationParticipants(
  workspace: WorkspaceContext,
  parentSessionId: string,
): Promise<readonly CollaborationParticipantView[]> {
  const participants: CollaborationParticipantView[] = [];
  for (const sessionId of await listSessionIds(workspace)) {
    const participant = participantOfDerivedSession(sessionId, parentSessionId);
    if (participant === undefined) {
      continue;
    }
    const records = await openSessionLog({ store: workspace.events, sessionId }).records();
    participants.push({ participant, status: collaborationParticipantStatusOf(records) });
  }
  return participants;
}

export async function collaborationHistory(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<readonly CollaborationMessage[]> {
  const records = await openSessionLog({ store: workspace.events, sessionId }).records();
  const history = collaborationHistoryOf(records);
  const replies: CollaborationMessage[] = [];
  const resolved: CollaborationMessage[] = [];
  const targetRecords = new Map<string, readonly StoredRecord<SessionEvent>[]>();
  for (const message of history) {
    if (message.status === 'failed') {
      resolved.push(message);
      continue;
    }
    let status: CollaborationMessage['status'] = message.status;
    for (const target of message.to) {
      let records = targetRecords.get(target.sessionId);
      if (records === undefined) {
        records = await openSessionLog({
          store: workspace.events,
          sessionId: target.sessionId,
        }).records();
        targetRecords.set(target.sessionId, records);
      }
      status = collaborationMessageStatusOf(message, records);
      replies.push(...collaborationRepliesOf(message, records));
    }
    resolved.push({ ...message, status });
  }
  return [...resolved, ...replies].sort((left, right) => left.createdAt - right.createdAt);
}

export async function sendUserCollaborationMessage(input: {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  readonly targetSessionId: string;
  readonly body: string;
  readonly intent: Exclude<CollaborationIntent, 'coordinate'>;
  readonly id: string;
  readonly now: number;
  readonly broker: CollaborationBroker;
}): Promise<CollaborationMessage> {
  const participants = await listCollaborationParticipants(input.workspace, input.sessionId);
  const target = participants.find(
    (item) => item.participant.sessionId === input.targetSessionId && item.status === 'active',
  )?.participant;
  if (target === undefined) {
    throw new Error('该 Agent 已结束当前任务。请选择仍在运行的 Agent。');
  }
  const ledger = openSessionLog({ store: input.workspace.events, sessionId: input.sessionId });
  const targetInbox = openSessionLog({
    store: input.workspace.events,
    sessionId: target.sessionId,
  });
  const modelText = interventionModelTextOf(input.intent, input.body);
  const delivered = await deliverCollaborationMessage({
    id: input.id,
    sessionId: input.sessionId,
    from: { kind: 'user', id: 'user' },
    to: [target],
    body: input.body,
    intent: input.intent,
    createdAt: input.now,
    ledger,
    recipients: new Map([
      [
        target.sessionId,
        async () => {
          const targetRecords = await targetInbox.records();
          if (
            targetRecords.some(
              (record) =>
                record.value.type === 'user.message' &&
                record.value.collaborationMessageId === input.id,
            )
          ) {
            return true;
          }
          const recorded = targetRecords.find(
            (record) =>
              record.value.type === 'extension' &&
              record.value.extType === COLLABORATION_INBOX_EVENT &&
              record.value.payload.id === input.id,
          );
          if (recorded !== undefined) {
            if (recorded.value.type !== 'extension' || recorded.value.payload.body !== modelText) {
              throw new Error('同一消息标识对应了不同内容。');
            }
          } else {
            await targetInbox.append([
              {
                type: 'extension',
                extType: COLLABORATION_INBOX_EVENT,
                payload: { id: input.id, body: modelText, createdAt: input.now },
                at: input.now,
              },
            ]);
          }
          const accepted = input.broker.deliver(target.sessionId, {
            id: input.id,
            text: modelText,
            at: input.now,
          });
          if (!accepted) {
            await targetInbox.append([
              {
                type: 'extension',
                extType: COLLABORATION_INBOX_CANCELLED_EVENT,
                payload: { messageId: input.id },
                at: input.now,
              },
            ]);
          }
          return accepted;
        },
      ],
    ]),
  });
  if (delivered.status === 'failed') {
    throw new Error('消息未送达，该 Agent 已结束当前任务。请选择仍在运行的 Agent。');
  }
  return delivered;
}

export async function sendAgentCollaborationMessage(input: {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  readonly senderSessionId: string;
  readonly targetSessionId: string;
  readonly body: string;
  readonly id: string;
  readonly now: number;
  readonly runId: string;
  readonly broker: CollaborationBroker;
}): Promise<CollaborationMessage> {
  if (input.senderSessionId === input.targetSessionId) {
    throw new Error('不能向当前 Agent 自身发送协作消息。');
  }
  const derived = await listCollaborationParticipants(input.workspace, input.sessionId);
  const root: CollaborationParticipantView = {
    participant: { kind: 'root', id: 'root', sessionId: input.sessionId },
    status: await participantStatus(input.workspace, input.sessionId),
  };
  const participants = [root, ...derived];
  const sender = participants.find(
    (item) => item.participant.sessionId === input.senderSessionId,
  )?.participant;
  const target = participants.find(
    (item) => item.participant.sessionId === input.targetSessionId && item.status === 'active',
  )?.participant;
  if (sender === undefined || target === undefined) {
    throw new Error('发送者或接收者当前不在这个协作会话中。');
  }
  const ledger = openSessionLog({ store: input.workspace.events, sessionId: input.sessionId });
  const targetInbox = openSessionLog({
    store: input.workspace.events,
    sessionId: target.sessionId,
  });
  const delivered = await deliverCollaborationMessage({
    id: input.id,
    sessionId: input.sessionId,
    runId: input.runId,
    from: sender,
    to: [target],
    body: input.body,
    intent: 'coordinate',
    createdAt: input.now,
    ledger,
    recipients: new Map([
      [
        target.sessionId,
        async () => {
          await targetInbox.append([
            {
              type: 'extension',
              extType: COLLABORATION_INBOX_EVENT,
              payload: {
                id: input.id,
                body: interventionModelTextOf('coordinate', input.body),
                createdAt: input.now,
              },
              at: input.now,
            },
          ]);
          const accepted = input.broker.deliver(target.sessionId, {
            id: input.id,
            text: interventionModelTextOf('coordinate', input.body),
            at: input.now,
          });
          if (!accepted) {
            await targetInbox.append([
              {
                type: 'extension',
                extType: COLLABORATION_INBOX_CANCELLED_EVENT,
                payload: { messageId: input.id },
                at: input.now,
              },
            ]);
          }
          return accepted;
        },
      ],
    ]),
  });
  if (delivered.status === 'failed') {
    throw new Error('接收者已经离开运行边界，无法接收这条消息。');
  }
  return delivered;
}

async function participantStatus(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<CollaborationParticipantView['status']> {
  const records = await openSessionLog({ store: workspace.events, sessionId }).records();
  return collaborationParticipantStatusOf(records);
}
