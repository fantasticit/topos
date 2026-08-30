import type { HostBridge } from '@/host-bridge.js';
import type { AgentEnvelope } from '@/live-state.js';

export function createFakeHost(): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> | undefined }>;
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
  const bridge: HostBridge & { calls: typeof calls; emit: (envelope: AgentEnvelope) => void } = {
    calls,
    emit(envelope) {
      for (const listener of listeners) {
        listener(envelope);
      }
    },
    async call(method, params) {
      calls.push(params === undefined ? { method } : { method, params });
      if (
        [
          'workspace.list',
          'session.list',
          'skill.list',
          '@topos/plugin-skill.list',
          '@topos/plugin-app-theme.skin-list',
          '@topos/plugin-artifact.search-all',
          'expert.list',
        ].includes(method)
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
        method === 'model.upsert' ||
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
