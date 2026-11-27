import { vi } from 'vitest';
import type { PluginControlContext, PlatformInputOutcome } from '@topos/plugin-node-api';

export function fixture() {
  const values = new Map<string, string>();
  const outcomes = new Map<string, PlatformInputOutcome>();
  const sessions = new Map<string, string>();
  const docs = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, text: string) => {
      values.set(key, text);
    },
  };
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const submit = vi.fn(async (_input: unknown) => undefined);
  const cancel = vi.fn();
  const selectSummon = vi.fn(async () => undefined);
  const context: PluginControlContext = {
    home: '/tmp/topos-companions',
    userId: 'local',
    workspaceId: 'w1',
    runtime: { docs } as never,
    workspace: {
      list: async () => [{ id: 'w1', name: '工作区' }],
      contextOf: async (workspaceId: string) => ({ workspaceId }),
    } as never,
    capabilities: { isEnabled: async () => false, isAvailable: async () => false },
    peers: {
      call: vi.fn(async () => ({
        schemaVersion: 1,
        definitionId: 'role',
        hash: 'a'.repeat(64),
        persona: {
          name: '角色',
          source: '定义快照',
          description: '核对',
          tools: [],
          body: '逐项核对',
        },
      })) as never,
    },
    agent: {
      createSession: async (id, workspaceId) => {
        if (sessions.has(id)) {
          throw new Error('会话已经打开');
        }
        sessions.set(id, workspaceId);
      },
      session: (id) =>
        sessions.has(id) ? { workspaceId: sessions.get(id)!, phase: 'idle' } : undefined,
      submit,
      selectSummon,
      cancel,
      readInputOutcome: async (_w, _s, inputId) =>
        outcomes.get(inputId) ?? {
          seen: false,
          settled: false,
          text: '',
          attachments: [],
        },
      subscribe: (listener) => {
        const invoke = () => listener({ type: 'run.settled' });
        listeners.add(invoke);
        return () => {
          listeners.delete(invoke);
        };
      },
      listPending: () => [],
      pending: () => undefined,
      answer: () => false,
    },
  };
  return { context, docs, values, outcomes, sessions, submit, cancel, selectSummon, emit };
}
