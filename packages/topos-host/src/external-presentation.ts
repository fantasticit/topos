import { restoreExternalFileVersions } from './external-file-versions.js';
import { artifactSupersededEvent } from '@topos/plugin-artifact';
import { restoreExternalPresentation } from './external-presentation-recovery.js';
import type { AgentEvent } from '@topos/core/protocol';
import type { SessionContext } from '@topos/core';
import {
  createProviderPresentation,
  providerThought,
  externalFileMessage,
  externalFilePaths,
  externalMessageEvent,
  presentationRunId,
  type ExternalTask,
  type TaskEvent,
  type ProviderEvent,
  type ProviderPresentation,
} from '@topos/plugin-external-agent';
import { publishExternalFile } from './external-output-files.js';

interface TurnView {
  readonly task: ExternalTask;
  readonly instruction: string;
  readonly tools: ProviderPresentation;
  readonly messages: Map<string, string>;
  readonly thoughts: Set<string>;
  status: 'completed' | 'failed' | 'cancelled';
}
interface Options {
  readonly openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>;
  readonly emit: (task: ExternalTask, event: AgentEvent) => void;
}
export function createExternalPresentation(options: Options) {
  const turns = new Map<string, TurnView>();
  const viewOf = (task: ExternalTask, instruction = task.current?.id ?? task.id) => {
    let view = turns.get(instruction);
    if (!view) {
      view = {
        task,
        instruction,
        tools: createProviderPresentation(task.profile.provider, instruction),
        messages: new Map(),
        thoughts: new Set(),
        status: 'completed',
      };
      turns.set(instruction, view);
    }
    return view;
  };
  const { record, files, text } = presentationIo(options);
  return {
    async observe(task: ExternalTask, event: TaskEvent) {
      if (task.delivery !== 'conversation') {
        return;
      }
      if (event.kind !== 'provider' && event.kind !== 'result' && event.kind !== 'input') {
        return;
      }
      const view = viewOf(task, event.instructionId);
      if (event.kind === 'input') {
        await text(task, view, { kind: 'text', text: '', messageId: '__topos_state' });
        return;
      }
      if (event.kind === 'result') {
        const result = event.data as { status?: TurnView['status'] };
        view.status = result.status ?? 'failed';
        return;
      }
      const provider = event.data as ProviderEvent;
      if (provider.kind === 'text') {
        await text(task, view, provider);
      }
      if (provider.kind === 'observation') {
        const thought = providerThought(provider.data);
        if (thought !== undefined) {
          await text(
            task,
            view,
            { kind: 'text', text: thought, messageId: '__topos_thinking' },
            'thinking',
          );
        }
        const projected = view.tools.observe(provider.data);
        if (projected.events.length && view.messages.size === 0) {
          await text(task, view, { kind: 'text', text: '' });
        }
        await record(task, projected.events);
        if (projected.files.length) {
          await files(task, view.instruction, projected.files);
        }
      }
      if (provider.kind === 'error') {
        await text(task, view, {
          kind: 'text',
          messageId: 'error',
          text: `\n执行未完成：${provider.message}`,
        });
      }
    },
    async complete(task: ExternalTask) {
      if (task.delivery !== 'conversation') {
        return;
      }
      const view = viewOf(task);
      const events = view.tools.finish(view.status);
      for (const [id, body] of view.messages) {
        if (!view.thoughts.has(id)) {
          await files(task, view.instruction, externalFilePaths(body));
        }
        events.push(
          externalMessageEvent(
            id,
            task.profile.name,
            externalFileMessage(body),
            true,
            true,
            view.status,
            view.thoughts.has(id) ? 'thinking' : undefined,
          ),
        );
      }
      await record(task, events);
      turns.delete(view.instruction);
    },
    /** 持久投递失败时仍收束实时内容；失败索引由原执行器记录。 */
    failed: (task: ExternalTask, event: ProviderEvent) =>
      emitFailedPresentation(options, turns.get(task.current?.id ?? task.id), task, event),
    restoreVersions: (task: ExternalTask) =>
      restoreExternalFileVersions(task, options.openSession, record),
    restoreFiles: (task: ExternalTask, records: readonly { event: TaskEvent }[]) =>
      restoreExternalPresentation(task, records, { ...options, record, files }),
  };
}

function presentationIo(options: Options) {
  async function record(task: ExternalTask, events: readonly AgentEvent[]) {
    if (!events.length) {
      return;
    }
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    await owner.log.append(
      events.map((event) => ({
        type: 'extension' as const,
        extType: 'topos.external-agent.frame',
        at: Date.now(),
        payload: {
          taskId: task.id,
          instructionId: task.current?.id ?? presentationRunId(event),
          event,
        },
      })),
    );
    for (const event of events) {
      options.emit(task, event);
    }
  }
  async function files(task: ExternalTask, instruction: string, paths: readonly string[]) {
    let succeeded = true;
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    for (const file of new Set(paths)) {
      try {
        const published = await publishExternalFile(owner, task, instruction, file);
        if (published) {
          await record(task, [
            published.event,
            ...(published.supersedes
              ? [artifactSupersededEvent(published.supersedes, published.id)]
              : []),
          ]);
        }
      } catch (error) {
        succeeded = false;
        await record(task, [
          { type: 'notice', level: 'warn', message: `文件预览未生成：${String(error)}` },
        ]);
      }
    }
    return succeeded;
  }
  async function text(
    task: ExternalTask,
    view: TurnView,
    event: Extract<ProviderEvent, { kind: 'text' }>,
    channel?: 'thinking',
  ) {
    const id = `${view.instruction}:${event.messageId ?? 'answer'}`;
    if (channel) {
      view.thoughts.add(id);
    }
    const first = !view.messages.has(id);
    const previous = view.messages.get(id) ?? '';
    view.messages.set(id, previous + event.text);
    if (event.done) {
      if (!channel) {
        await files(task, view.instruction, externalFilePaths(previous + event.text));
      }
      await record(task, [
        externalMessageEvent(
          id,
          task.profile.name,
          externalFileMessage(previous + event.text),
          true,
          true,
          undefined,
          channel,
        ),
      ]);
    } else if (first) {
      await record(task, [
        externalMessageEvent(id, task.profile.name, event.text, false, false, undefined, channel),
      ]);
    } else {
      options.emit(
        task,
        externalMessageEvent(id, task.profile.name, event.text, false, false, undefined, channel),
      );
    }
  }

  return { record, files, text };
}

function emitFailedPresentation(
  options: Options,
  view: TurnView | undefined,
  task: ExternalTask,
  event: ProviderEvent,
) {
  if (!view) {
    return;
  }
  if (event.kind === 'error') {
    if (view.messages.has(`${view.instruction}:error`)) {
      return;
    }
    options.emit(
      task,
      externalMessageEvent(`${view.instruction}:error`, task.profile.name, event.message, false),
    );
  }
  if (event.kind === 'terminal' && event.status !== 'completed') {
    for (const [id, body] of view.messages) {
      options.emit(
        task,
        externalMessageEvent(
          id,
          task.profile.name,
          externalFileMessage(body),
          true,
          true,
          event.status,
          view.thoughts.has(id) ? 'thinking' : undefined,
        ),
      );
    }
    options.emit(
      task,
      externalMessageEvent(
        `${view.instruction}:error`,
        task.profile.name,
        '',
        true,
        false,
        event.status,
      ),
    );
  }
}
