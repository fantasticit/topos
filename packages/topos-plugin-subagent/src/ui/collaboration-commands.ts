import type { UiControlProxy as HostBridge } from '@topos/ui-extension';

export type CollaborationParticipantKind = 'root' | 'subagent' | 'member';
export const INTERVENTION_INTENTS = [
  'adjust',
  'context',
  'progress',
  'explain',
  'redirect',
] as const;
export type InterventionIntent = (typeof INTERVENTION_INTENTS)[number];

export interface CollaborationParticipantRow {
  readonly participant: {
    readonly kind: CollaborationParticipantKind;
    readonly id: string;
    readonly sessionId: string;
    readonly expert?: string | undefined;
    readonly displayName?: string | undefined;
  };
  readonly status: 'active' | 'ended';
}

export interface CollaborationMessageRow {
  readonly id: string;
  readonly from: { readonly kind: string; readonly id: string; readonly sessionId?: string };
  readonly to: readonly {
    readonly kind: string;
    readonly id: string;
    readonly sessionId: string;
  }[];
  readonly body: string;
  readonly intent?: InterventionIntent | 'coordinate' | undefined;
  readonly replyTo?: string | undefined;
  readonly createdAt: number;
  readonly status:
    'queued' | 'delivered' | 'consumed' | 'replied' | 'completed-without-reply' | 'failed';
}

export async function listCollaboration(
  bridge: HostBridge,
  sessionId: string,
): Promise<readonly CollaborationParticipantRow[]> {
  return participantRowsOf(
    await bridge.call('@topos/plugin-subagent.collaboration-list', { sessionId }),
  );
}

export async function collaborationHistory(
  bridge: HostBridge,
  sessionId: string,
): Promise<readonly CollaborationMessageRow[]> {
  return messageRowsOf(
    await bridge.call('@topos/plugin-subagent.collaboration-history', { sessionId }),
  );
}

export async function sendCollaborationMessage(
  bridge: HostBridge,
  sessionId: string,
  targetSessionId: string,
  intent: InterventionIntent,
  body: string,
  messageId: string = globalThis.crypto.randomUUID(),
): Promise<void> {
  await bridge.call('@topos/plugin-subagent.collaboration-send', {
    sessionId,
    targetSessionId,
    intent,
    body,
    messageId,
  });
}

export function participantRowsOf(value: unknown): readonly CollaborationParticipantRow[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const record = asRecord(item);
    const participant = asRecord(record?.participant);
    const kind = participant?.kind;
    const status = record?.status;
    if (
      participant === undefined ||
      (kind !== 'root' && kind !== 'subagent' && kind !== 'member') ||
      (status !== 'active' && status !== 'ended') ||
      typeof participant.id !== 'string' ||
      typeof participant.sessionId !== 'string'
    ) {
      return [];
    }
    return [
      {
        participant: {
          kind,
          id: participant.id,
          sessionId: participant.sessionId,
          ...(typeof participant.expert === 'string' ? { expert: participant.expert } : {}),
          ...(typeof participant.displayName === 'string'
            ? { displayName: participant.displayName }
            : {}),
        },
        status,
      },
    ];
  });
}

export function messageRowsOf(value: unknown): readonly CollaborationMessageRow[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const record = asRecord(item);
    const from = participantRefOf(record?.from, false);
    const to = Array.isArray(record?.to)
      ? record.to.flatMap((target) => {
          const parsed = participantRefOf(target, true);
          return parsed === undefined ? [] : [parsed as CollaborationMessageRow['to'][number]];
        })
      : [];
    const status = record?.status;
    if (
      record === undefined ||
      typeof record.id !== 'string' ||
      typeof record.body !== 'string' ||
      typeof record.createdAt !== 'number' ||
      from === undefined ||
      to.length === 0 ||
      (status !== 'queued' &&
        status !== 'delivered' &&
        status !== 'consumed' &&
        status !== 'replied' &&
        status !== 'completed-without-reply' &&
        status !== 'failed')
    ) {
      return [];
    }
    const intent = intentOf(record.intent);
    return [
      {
        id: record.id,
        from,
        to,
        body: record.body,
        createdAt: record.createdAt,
        status,
        ...(intent === undefined ? {} : { intent }),
        ...(typeof record.replyTo === 'string' ? { replyTo: record.replyTo } : {}),
      },
    ];
  });
}

function intentOf(value: unknown): CollaborationMessageRow['intent'] {
  return value === 'coordinate' ||
    (typeof value === 'string' && INTERVENTION_INTENTS.includes(value as InterventionIntent))
    ? (value as CollaborationMessageRow['intent'])
    : undefined;
}

function participantRefOf(
  value: unknown,
  requireSession: boolean,
): { readonly kind: string; readonly id: string; readonly sessionId?: string } | undefined {
  const record = asRecord(value);
  if (
    record === undefined ||
    typeof record.kind !== 'string' ||
    typeof record.id !== 'string' ||
    (requireSession && typeof record.sessionId !== 'string')
  ) {
    return undefined;
  }
  return {
    kind: record.kind,
    id: record.id,
    ...(typeof record.sessionId === 'string' ? { sessionId: record.sessionId } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}
