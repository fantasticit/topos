import { type AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

export function createFakeHost(): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> | undefined }>;
  /** 这条连接上订过哪些会话，按订阅顺序。**重复订同一条会出现两次**——那正是要看的。 */
  readonly attached: readonly string[];
  emit(envelope: AgentEnvelope): void;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> | undefined }> = [];
  const listeners = new Set<(envelope: AgentEnvelope) => void>();
  let releaseClosed = (): void => undefined;
  const closed = new Promise<void>((resolve) => {
    releaseClosed = resolve;
  });
  let sessions = 0;
  const attached: string[] = [];
  const bridge: HostBridge & {
    calls: typeof calls;
    attached: readonly string[];
    emit: (envelope: AgentEnvelope) => void;
  } = {
    calls,
    attached,
    emit(envelope) {
      for (const listener of listeners) {
        listener(envelope);
      }
    },
    async call(method, params) {
      calls.push(params === undefined ? { method } : { method, params });
      if (
        method === 'workspace.list' ||
        method === 'session.list' ||
        method === 'skill.list' ||
        method === 'expert.list' ||
        method === 'appearance.theme-packs'
      ) {
        return [];
      }
      if (method === 'library.search' || method === 'library.search-all') {
        return [];
      }
      if (method === 'model.list') {
        return { currentId: null, profiles: [] };
      }
      if (method === 'workspace.create') {
        return { id: 'main', name: 'main' };
      }
      if (method === 'workspace.select') {
        return { workspaceId: params?.workspaceId };
      }
      if (method === 'session.create') {
        sessions += 1;
        return {
          sessionId: `s${sessions}`,
          workspaceId: params?.workspaceId ?? 'main',
          phase: 'idle',
        };
      }
      if (
        method === 'session.submit' ||
        method === 'session.interrupt' ||
        method === 'session.answer' ||
        method === 'model.select'
      ) {
        return { ok: true, phase: 'running' };
      }
      return {};
    },
    attach(sessionId) {
      attached.push(sessionId);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close() {
      listeners.clear();
      releaseClosed();
    },
    closed,
  };
  return bridge;
}

/** 仅供外观同步测试保留的语义化名字。 */
export function createAppearanceFakeHost(): ReturnType<typeof createFakeHost> {
  return createFakeHost();
}
