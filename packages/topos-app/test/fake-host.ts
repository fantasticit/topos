import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { FILE_OWNER } from './fixtures/file-frames.js';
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

/**
 * 合成的通用文件来源（U15）：与 `fixtures/file-frames.ts` 的文件块 owner 同一个插件，
 * 实时文件行与回放补行因此都按它路由。用例按这几个方法名应答，不写真实插件的名字。
 */
export const FAKE_FILE_METHODS = {
  list: 'files.list',
  read: 'files.read',
  thumbnail: 'files.thumbnail',
  explain: 'files.explain',
  reveal: 'files.reveal',
} as const;

const FAKE_FILE_SOURCE_PLUGIN = {
  id: FILE_OWNER,
  version: '1.0.0',
  digest: 'sha256:fixture-files',
  source: 'bundled',
  state: 'active',
  capability: { title: '文件夹具', description: '合成文件来源。', icon: null },
  controls: Object.values(FAKE_FILE_METHODS),
  surfaces: [],
  fileSources: [{ id: 'files', title: '我的文件', ...FAKE_FILE_METHODS }],
};

/** 已解码的那一行目录（`useSessionFiles` 一类直接吃目录的用例用）。 */
export const FAKE_FILE_CATALOG = pluginCatalogRowsOf([FAKE_FILE_SOURCE_PLUGIN]);

const FAKE_PLUGINS: readonly { readonly id: string; readonly controls: readonly string[] }[] = [
  { id: 'fixture.desktop-pet', controls: ['desktop-pet.pets.list'] },
  { id: 'fixture.artifact', controls: ARTIFACT_CONTROLS },
  { id: 'fixture.team', controls: ['team.blackboard.read'] },
  FAKE_FILE_SOURCE_PLUGIN,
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
  if (
    params?.method === 'desktop-pet.pets.list' ||
    params?.method === 'library.search' ||
    params?.method === 'library.search-all'
  ) {
    return [];
  }
  if (params?.method === FAKE_FILE_METHODS.list) {
    return { items: [], total: 0 };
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
