import type { HostBridge } from '@topos/ui/rpc.js';

interface FakeAppHost extends HostBridge {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> | undefined }>;
}

export function createFakeHost(): FakeAppHost {
  const calls: FakeAppHost['calls'] = [];
  let sessions = 0;

  return {
    calls,
    async call(method, params) {
      calls.push(params === undefined ? { method } : { method, params });
      if (
        method === 'workspace.list' ||
        method === 'session.list' ||
        method === 'skill.list' ||
        method === 'expert.list' ||
        method === 'appearance.theme-packs' ||
        method === 'library.search' ||
        method === 'library.search-all'
      ) {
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
          sessionId: `s${String(sessions)}`,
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
  };
}
