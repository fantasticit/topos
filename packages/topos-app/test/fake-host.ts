import { type AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';

function rejectRemovedLegacyMethod(method: string): void {
  if (method.startsWith('library.') || method.startsWith('plugin.kernel.')) {
    throw new RpcError(-32601, 'unknown method', { code: 'UNKNOWN_METHOD' });
  }
}

const ARTIFACT_CONTROLS = [
  'library.search',
  'library.search-all',
  'library.reveal',
  'library.delete',
  'library.explain',
  'library.retrieve',
  'library.thumbnail',
  'library.attach',
];

const FAKE_PLUGINS = [
  { id: 'fixture.desktop-pet', controls: ['desktop-pet.pets.list'] },
  { id: 'fixture.artifact', controls: ARTIFACT_CONTROLS },
  { id: 'fixture.context', controls: ['context.usage'] },
  { id: 'fixture.team', controls: ['team.blackboard.read'] },
];

function assertPluginControlOwner(params: Record<string, unknown> | undefined): void {
  const method = params?.method;
  const owners =
    typeof method === 'string'
      ? FAKE_PLUGINS.filter((plugin) => plugin.controls.includes(method))
      : [];
  if (owners.length === 0) {
    return;
  }
  if (owners.length !== 1 || params?.pluginId !== owners[0]?.id) {
    throw new RpcError(-32602, 'invalid plugin control owner', {
      code: 'PLUGIN_CONTROL_OWNER_MISMATCH',
    });
  }
}

function fakePluginControlResponse(
  params: Record<string, unknown> | undefined,
): unknown | undefined {
  if (params?.method === 'context.usage') {
    return {
      estimatedTokens: 0,
      limitTokens: 1_000_000,
      limitSource: 'assumed',
      unsizedBlobs: 0,
      parts: [],
    };
  }
  if (
    params?.method === 'desktop-pet.pets.list' ||
    params?.method === 'library.search' ||
    params?.method === 'library.search-all'
  ) {
    return [];
  }
  return undefined;
}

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
      rejectRemovedLegacyMethod(method);
      if (
        method === 'workspace.list' ||
        method === 'session.list' ||
        method === 'expert.list' ||
        method === 'appearance.theme-packs'
      ) {
        return [];
      }
      if (method === 'plugin.list') {
        return FAKE_PLUGINS;
      }
      if (method === 'plugin.commands') {
        return { commands: [], rejected: [] };
      }
      if (method === 'plugin.call') {
        assertPluginControlOwner(params);
        const response = fakePluginControlResponse(params);
        if (response !== undefined) {
          return response;
        }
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
