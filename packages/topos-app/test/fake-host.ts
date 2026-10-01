import { type AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

export const FIXTURE_APPEARANCE_PLUGIN = {
  id: 'fixture.appearance',
  version: '1.0.0',
  digest: 'fixture-appearance-digest',
  source: 'bundled',
  state: 'active',
  capability: { title: '夹具外观', description: '测试外观控制路由。', icon: null },
  controls: ['theme.skin.save', 'theme.skin.list', 'theme.skin.remove'],
  surfaces: [],
} as const;

const LEGACY_FIXTURE_METHODS: Readonly<Record<string, string>> = {
  'theme.skin.save': 'desktop.skin.save',
  'theme.skin.list': 'desktop.skin.list',
  'theme.skin.remove': 'desktop.skin.remove',
};

const NOT_A_FIXTURE_CALL = Symbol('not-a-fixture-call');

function fixturePluginResponse(
  bridge: HostBridge,
  method: string,
  params: Record<string, unknown> | undefined,
): unknown {
  if (method === 'plugin.list') {
    return [FIXTURE_APPEARANCE_PLUGIN];
  }
  if (method === 'plugin.call') {
    const controlMethod = params?.method;
    const routed =
      typeof controlMethod === 'string' ? LEGACY_FIXTURE_METHODS[controlMethod] : undefined;
    if (routed === undefined || params?.pluginId !== FIXTURE_APPEARANCE_PLUGIN.id) {
      throw new Error('夹具插件 control 未声明。');
    }
    const input =
      typeof params?.params === 'object' && params.params !== null
        ? (params.params as Record<string, unknown>)
        : undefined;
    return bridge.call(routed, input);
  }
  if (method === 'desktop.skin.list') {
    return [];
  }
  if (method === 'desktop.skin.save' || method === 'desktop.skin.remove') {
    return {};
  }
  return NOT_A_FIXTURE_CALL;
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
      if (
        method === 'workspace.list' ||
        method === 'session.list' ||
        method === 'skill.list' ||
        method === 'expert.list'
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

/** 仅供外观迁移测试：给基础假宿主装一个 synthetic control 所有者。 */
export function createAppearanceFakeHost(): ReturnType<typeof createFakeHost> {
  const bridge = createFakeHost();
  const baseCall = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    const fixture = fixturePluginResponse(bridge, method, params);
    if (fixture !== NOT_A_FIXTURE_CALL) {
      bridge.calls.push(params === undefined ? { method } : { method, params });
      return fixture;
    }
    return baseCall(method, params);
  };
  return bridge;
}
