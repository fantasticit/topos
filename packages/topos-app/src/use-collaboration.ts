import { useCallback, useEffect, useRef, useState } from 'react';

import {
  collaborationHistory,
  listCollaboration,
  sendCollaborationMessage,
  type CollaborationMessageRow,
  type CollaborationParticipantRow,
  type InterventionIntent,
} from './collaboration-commands.js';
import type { HostBridge } from './host-bridge.js';

export interface CollaborationPort {
  readonly participants: readonly CollaborationParticipantRow[];
  readonly messages: readonly CollaborationMessageRow[];
  readonly loading: boolean;
  readonly error?: string | undefined;
  send(targetSessionId: string, intent: InterventionIntent, body: string): Promise<void>;
  refresh(): Promise<void>;
}

function retainEqualRows<T>(current: readonly T[], next: readonly T[]): readonly T[] {
  return JSON.stringify(current) === JSON.stringify(next) ? current : next;
}

export function useCollaboration(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  refreshKey: number,
): CollaborationPort | undefined {
  const [participants, setParticipants] = useState<readonly CollaborationParticipantRow[]>([]);
  const [messages, setMessages] = useState<readonly CollaborationMessageRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const requestRef = useRef(0);
  const pendingMessageRef = useRef<{ readonly key: string; readonly id: string } | undefined>(
    undefined,
  );
  const load = useCallback(
    async (showLoading: boolean) => {
      if (bridge === undefined || sessionId === null) {
        setParticipants([]);
        setMessages([]);
        return;
      }
      const request = requestRef.current + 1;
      requestRef.current = request;
      if (showLoading) {
        setLoading(true);
      }
      try {
        const [nextParticipants, nextMessages] = await Promise.all([
          listCollaboration(bridge, sessionId),
          collaborationHistory(bridge, sessionId),
        ]);
        if (request !== requestRef.current) {
          return;
        }
        setParticipants((current) => retainEqualRows(current, nextParticipants));
        setMessages((current) => retainEqualRows(current, nextMessages));
        setError(undefined);
      } catch (cause) {
        if (request !== requestRef.current) {
          return;
        }
        setError(cause instanceof Error ? cause.message : '协作会话加载失败。');
      } finally {
        if (showLoading && request === requestRef.current) {
          setLoading(false);
        }
      }
    },
    [bridge, sessionId],
  );
  const refresh = useCallback(() => load(true), [load]);
  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);
  useEffect(() => {
    if (!participants.some((item) => item.status === 'active')) {
      return;
    }
    const timer = window.setInterval(() => void load(false), 2_000);
    return () => window.clearInterval(timer);
  }, [load, participants]);
  if (bridge === undefined || sessionId === null) {
    return undefined;
  }
  return {
    participants,
    messages,
    loading,
    ...(error === undefined ? {} : { error }),
    refresh,
    async send(targetSessionId, intent, body) {
      const key = JSON.stringify([sessionId, targetSessionId, intent, body]);
      const messageId =
        pendingMessageRef.current?.key === key
          ? pendingMessageRef.current.id
          : globalThis.crypto.randomUUID();
      pendingMessageRef.current = { key, id: messageId };
      try {
        await sendCollaborationMessage(bridge, sessionId, targetSessionId, intent, body, messageId);
        pendingMessageRef.current = undefined;
        await refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '消息发送失败，请重试。');
        throw cause;
      }
    },
  };
}
