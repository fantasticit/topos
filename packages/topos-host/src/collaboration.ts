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
} from './collaboration-history.js';
import { serializeCollaborationDelivery } from './collaboration-delivery-lock.js';
import { collaborationConflict, collaborationRejected } from './collaboration-errors.js';
import { interventionModelTextOf } from './collaboration-intervention.js';
import { assertValidCollaborationReply } from './collaboration-reply.js';

export { interventionModelTextOf } from './collaboration-intervention.js';
export {
  COLLABORATION_DELIVERY_EVENT,
  COLLABORATION_MESSAGE_EVENT,
  collaborationHistoryOf,
  collaborationMessageStatusOf,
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
  readonly replyTo?: string | undefined;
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
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
    createdAt: input.createdAt,
    status: 'queued',
  };
}

export async function deliverCollaborationMessage(
  input: DeliverInput,
): Promise<CollaborationMessage> {
  return serializeCollaborationDelivery(`${input.sessionId}\0${input.id}`, () =>
    deliverOnce(input),
  );
}

async function deliverOnce(input: DeliverInput): Promise<CollaborationMessage> {
  const existing =
    input.ledger.records === undefined
      ? undefined
      : collaborationHistoryOf(await input.ledger.records()).find(
          (message) => message.id === input.id,
        );
  if (existing !== undefined && !sameMessage(existing, input)) {
    throw collaborationConflict();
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
  for (const target of input.to) {
    const recipient = input.recipients.get(target.sessionId);
    if (recipient === undefined || !(await recipient())) {
      status = 'failed';
      break;
    }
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
    ...(input.intent === undefined ? {} : { intent: input.intent }),
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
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
    existing.replyTo === input.replyTo &&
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
  const resolved: CollaborationMessage[] = [];
  const repliedIds = new Set(
    history.flatMap((message) => (message.replyTo ? [message.replyTo] : [])),
  );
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
    }
    if (repliedIds.has(message.id)) {
      status = 'replied';
    }
    resolved.push({ ...message, status });
  }
  return resolved.sort((left, right) => left.createdAt - right.createdAt);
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
    throw collaborationRejected('该 Agent 已结束当前任务。请选择仍在运行的 Agent。');
  }
  const ledger = openSessionLog({ store: input.workspace.events, sessionId: input.sessionId });
  const targetInbox = openSessionLog({
    store: input.workspace.events,
    sessionId: target.sessionId,
  });
  const modelText = interventionModelTextOf(input.intent, input.body, input.id);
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
              throw collaborationConflict();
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
    throw collaborationRejected('消息未送达，该 Agent 已结束当前任务。请选择仍在运行的 Agent。');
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
  readonly replyTo?: string | undefined;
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
  if (input.replyTo !== undefined) {
    assertValidCollaborationReply(collaborationHistoryOf(await ledger.records()), {
      replyTo: input.replyTo,
      senderSessionId: input.senderSessionId,
      targetSessionId: input.targetSessionId,
    });
  }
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
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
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
    throw collaborationRejected('接收者已经离开运行边界，无法接收这条消息。');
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
