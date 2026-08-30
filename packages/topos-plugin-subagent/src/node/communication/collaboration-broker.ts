import type { ModelVisibleEvent } from '@topos/core';
import type { AgentExtension } from '@topos/core/extension';

import type { WorkspaceContext } from '@topos/core';
import type { CollaborationParticipantView } from './collaboration.js';

interface CollaborationInput {
  readonly id: string;
  readonly text: string;
  readonly at: number;
}

export const COLLABORATION_INBOX_EVENT = 'topos.collaboration.inbox';
export const COLLABORATION_INBOX_CANCELLED_EVENT = 'topos.collaboration.inbox-cancelled';

export const SUBAGENT_COMMUNICATION_SERVICE = '@topos/plugin-subagent.communication';
export type CollaborationParticipantProvider = (
  workspace: WorkspaceContext,
  parentSessionId: string,
) => Promise<readonly CollaborationParticipantView[]>;
export interface CollaborationBroker {
  registerParticipants(owner: string, provider: CollaborationParticipantProvider): () => void;
  additionalParticipants(
    workspace: WorkspaceContext,
    parentSessionId: string,
  ): Promise<readonly CollaborationParticipantView[]>;
  dispose(): void;
  open(sessionId: string, receiver?: symbol): () => void;
  available(sessionId: string): boolean;
  deliver(sessionId: string, input: CollaborationInput): boolean;
  claim(sessionId: string, receiver?: symbol): readonly ModelVisibleEvent[];
}

export function createCollaborationBroker(): CollaborationBroker {
  const providers = new Map<string, CollaborationParticipantProvider>();
  const receivers = new Map<string, symbol[]>();
  const sealed = new Set<symbol>();
  const pending = new Map<string, CollaborationInput[]>();
  return Object.freeze({
    registerParticipants(owner: string, provider: CollaborationParticipantProvider): () => void {
      if (providers.has(owner)) {
        throw new Error(`参与者来源重复：${owner}`);
      }
      providers.set(owner, provider);
      return () => {
        if (providers.get(owner) === provider) {
          providers.delete(owner);
        }
      };
    },
    async additionalParticipants(workspace: WorkspaceContext, parentSessionId: string) {
      const results = await Promise.all(
        [...providers.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, provider]) => provider(workspace, parentSessionId)),
      );
      return results.flat();
    },
    dispose(): void {
      providers.clear();
      receivers.clear();
      sealed.clear();
      pending.clear();
    },
    open(sessionId: string, receiver = Symbol(sessionId)): () => void {
      const opened = receivers.get(sessionId) ?? [];
      opened.push(receiver);
      receivers.set(sessionId, opened);
      let closed = false;
      return () => {
        if (closed) {
          return;
        }
        closed = true;
        const remaining = (receivers.get(sessionId) ?? []).filter((one) => one !== receiver);
        sealed.delete(receiver);
        if (remaining.length === 0) {
          receivers.delete(sessionId);
          pending.delete(sessionId);
        } else {
          receivers.set(sessionId, remaining);
        }
      };
    },
    available(sessionId: string): boolean {
      const primary = receivers.get(sessionId)?.[0];
      return primary !== undefined && !sealed.has(primary);
    },
    deliver(sessionId: string, input: CollaborationInput): boolean {
      if (!this.available(sessionId)) {
        return false;
      }
      const queue = pending.get(sessionId) ?? [];
      if (!queue.some((queued) => queued.id === input.id)) {
        queue.push(input);
      }
      pending.set(sessionId, queue);
      return true;
    },
    claim(sessionId: string, receiver?: symbol): readonly ModelVisibleEvent[] {
      const primary = receivers.get(sessionId)?.[0];
      if (receiver !== undefined && primary !== receiver) {
        return [];
      }
      const queue = pending.get(sessionId) ?? [];
      pending.delete(sessionId);
      if (queue.length === 0 && primary !== undefined) {
        sealed.add(primary);
      }
      return queue.map((input) => ({
        type: 'user.message',
        text: input.text,
        collaborationMessageId: input.id,
        at: input.at,
      }));
    },
  });
}

const EXTENSION_BROKERS = new WeakMap<AgentExtension, CollaborationBroker>();

export function collaborationAgentExtension(broker: CollaborationBroker): AgentExtension {
  const extension: AgentExtension = ({ run, config }) => {
    const matching = config.agentExtensions?.filter((one) => EXTENSION_BROKERS.get(one) === broker);
    if (matching?.length && matching.at(-1) !== extension) {
      return undefined;
    }
    const sessionId = run.session.sessionId;
    const receiver = Symbol(sessionId);
    let close: (() => void) | undefined;
    return {
      prepare: async () => {
        close = broker.open(sessionId, receiver);
        try {
          const records = await run.session.log.records();
          const consumed = new Set(
            records.flatMap((record) => {
              const event = record.value;
              return event.type === 'user.message' && event.collaborationMessageId !== undefined
                ? [event.collaborationMessageId]
                : [];
            }),
          );
          const cancelled = new Set(
            records.flatMap((record) => {
              const event = record.value;
              return event.type === 'extension' &&
                event.extType === COLLABORATION_INBOX_CANCELLED_EVENT &&
                typeof event.payload.messageId === 'string'
                ? [event.payload.messageId]
                : [];
            }),
          );
          const lastSettledSeq = records.reduce(
            (latest, record) =>
              record.value.type === 'run.settled' ? Math.max(latest, record.seq) : latest,
            0,
          );
          for (const record of records) {
            const event = record.value;
            if (event.type !== 'extension' || event.extType !== COLLABORATION_INBOX_EVENT) {
              continue;
            }
            const id = typeof event.payload.id === 'string' ? event.payload.id : undefined;
            const text = typeof event.payload.body === 'string' ? event.payload.body : undefined;
            const at =
              typeof event.payload.createdAt === 'number' ? event.payload.createdAt : undefined;
            const settledAfterInbox = lastSettledSeq > record.seq;
            if (
              id !== undefined &&
              text !== undefined &&
              at !== undefined &&
              !consumed.has(id) &&
              !cancelled.has(id) &&
              !settledAfterInbox
            ) {
              broker.deliver(sessionId, { id, text, at });
            }
          }
        } catch (error) {
          close();
          throw error;
        }
      },
      claim: (base) => async () => {
        const claimed = await base();
        return claimed.length > 0 ? claimed : broker.claim(sessionId, receiver);
      },
      settle: async () => {
        close?.();
      },
    };
  };
  EXTENSION_BROKERS.set(extension, broker);
  return extension;
}
