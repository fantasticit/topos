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
import { EXTERNAL_LANGUAGE_DIRECTIVE } from '@/conversation-context.js';
import type { ProviderTurn } from '@/ports.js';

/**
 * 轮次文本里**正文那一段**——把恒定的语言规矩后缀精确剥掉。
 *
 * 每一轮末尾都跟着 `EXTERNAL_LANGUAGE_DIRECTIVE`（`task-execution.ts` 加的，两条投递
 * 分支共用一处）。钉着完整串的用例守的其实都是正文：指令的顺序、会话有没有复用。
 * 把那句规矩再钉一遍会让它们和「带没带语言规矩」那条用例在同一件事上互相绑死——
 * 改一个字要红一片，而其中没有一条是真的在守语言这件事。
 *
 * **用精确剥离而不是 `split('\n\n')[0]`**：正文自己可能含空行，切一刀会把它截断，
 * 于是用例悄悄变成只断开头几个字。
 */
export function promptBody(prompt: string): string {
  const suffix = `\n\n${EXTERNAL_LANGUAGE_DIRECTIVE}`;
  return prompt.endsWith(suffix) ? prompt.slice(0, -suffix.length) : prompt;
}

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
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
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
