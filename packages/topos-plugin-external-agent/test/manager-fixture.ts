import type { DocStore } from '@topos/core';
import {
  applyWorkOperations,
  dispatchingWorkStore,
  createWorkExecutorRegistry,
  type WorkExecutor,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';
import type { DispatchExternalTask, ExternalManagerOptions, TaskEvent } from '@/task-types.js';
import type { ProviderTurn } from '@/ports.js';

export function managerFixture() {
  const documents = new Map<string, string>();
  const docs = {
    async read(key: string) {
      return documents.get(key) ?? null;
    },
    async write(key: string, value: string) {
      documents.set(key, value);
    },
    async exists(key: string) {
      return documents.has(key);
    },
    async delete(key: string) {
      return documents.delete(key);
    },
    async list(prefix = '') {
      return [...documents.keys()].filter((key) => key.startsWith(prefix));
    },
    async runExclusive<T>(_key: string, action: () => Promise<T>) {
      return action();
    },
  } satisfies DocStore;
  let items: readonly WorkItem[] = [];
  const work: WorkStore = {
    async load() {
      return items;
    },
    async apply(operations) {
      const result = applyWorkOperations(items, operations);
      if (result.ok) {
        items = result.items;
      }
      return result;
    },
  };
  let wired = work;
  function connect(executor: WorkExecutor) {
    wired = dispatchingWorkStore({
      store: work,
      registry: createWorkExecutorRegistry({
        executors: { 'topos.external-agent': executor },
        onStalled(problem) {
          throw new Error(JSON.stringify(problem));
        },
      }),
    });
  }
  const materialized: string[] = [];
  const prompts: ProviderTurn[] = [];
  const audit: { action: string; outcome: string }[] = [];
  const events: TaskEvent[] = [];
  const adapter = {
    async run(turn: ProviderTurn) {
      prompts.push(turn);
      await turn.emit({ kind: 'session', sessionId: 'provider-session' });
      await turn.emit({ kind: 'text', text: '已执行' });
      return { status: 'completed' as const, sessionId: 'provider-session' };
    },
  };
  const options: ExternalManagerOptions = {
    userId: 'local',
    docs,
    lifecycleId: 'host-life',
    pid: 123,
    ownerAlive: () => false,
    journal: {
      async snapshot(taskId) {
        const event = [...events]
          .reverse()
          .find(
            (event) =>
              event.kind === 'state' && (event.data as { id?: string } | undefined)?.id === taskId,
          );
        return event?.data as import('@/task-types.js').ExternalTask | undefined;
      },
      async append(_task, event) {
        events.push(event);
      },
      async read() {
        return events.map((event, index) => ({ seq: index + 1, event }));
      },
      async result(text) {
        return { locator: text, bytes: text.length };
      },
      async text(ref) {
        return ref.locator;
      },
    },
    workspace: {
      async prepare(_id, project) {
        return { project, cwd: project };
      },
      async materialize(directory) {
        materialized.push(directory.cwd);
      },
      async exclusive(_directory, _signal, action) {
        return action();
      },
      async diff() {
        throw new Error('本用例不检查差异');
      },
      async merge() {
        throw new Error('本用例不合入');
      },
    },
    adapters: { codex: adapter, claude: adapter, gemini: adapter },
    async work() {
      return wired;
    },
    notify() {},
    async audit(_task, action, outcome) {
      audit.push({ action, outcome });
    },
  };
  const request: DispatchExternalTask = {
    ownerSessionId: 'owner',
    sessionId: 'external',
    workspaceId: 'workspace',
    profile: { id: 'codex', name: 'Codex', provider: 'codex', enabled: true, command: 'codex' },
    project: process.cwd(),
    text: '创建文件',
  };
  return { options, request, docs, work, events, materialized, prompts, audit, connect };
}
