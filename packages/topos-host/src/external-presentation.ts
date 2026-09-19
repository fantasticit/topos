import { restoreExternalFileVersions } from './external-file-versions.js';
import { artifactSupersededEvent } from '@topos/plugin-artifact';
import { restoreExternalPresentation } from './external-presentation-recovery.js';
import type { AgentEvent } from '@topos/core/protocol';
import type { SessionContext, SessionEvent } from '@topos/core';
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
  type ProviderResult,
  type ProviderPresentation,
} from '@topos/plugin-external-agent';
import { publishExternalFile } from './external-output-files.js';
import {
  EXTERNAL_FILE_NOTICE_CODE,
  createFileNoticeGate,
  externalFileNoticeOf,
} from './external-file-notice.js';
import type { ExternalFileProvenance } from './external-file-scope.js';

interface TurnView {
  readonly task: ExternalTask;
  readonly instruction: string;
  readonly tools: ProviderPresentation;
  readonly messages: Map<string, string>;
  readonly thoughts: Set<string>;
  status: 'completed' | 'failed' | 'cancelled';
  startedAt?: number;
  finishedAt?: number;
  result?: ProviderResult;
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
  const { record, files, text, forget } = presentationIo(options);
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
        view.startedAt = event.at;
        await text(task, view, { kind: 'text', text: '', messageId: '__topos_state' });
        return;
      }
      if (event.kind === 'result') {
        const result = event.data as ProviderResult;
        view.status = result.status ?? 'failed';
        view.result = result;
        view.finishedAt = event.at;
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
          await files(task, view.instruction, projected.files, 'write');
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
      await record(task, await settledFrames(task, view, files));
      try {
        await recordAccounting(options, task, view);
      } catch (error) {
        options.emit(task, {
          type: 'notice',
          level: 'warn',
          code: 'topos.external-agent.accounting-failed',
          message: `Agent 运行时已完成，但本次用量未能写入会话账本：${
            error instanceof Error ? error.message : String(error)
          }。`,
        });
      }
      forget(view.instruction);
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

async function recordAccounting(options: Options, task: ExternalTask, view: TurnView) {
  const reported = view.result?.usage;
  if (!reported) {
    return;
  }
  const startedAt = view.startedAt ?? task.current?.at ?? task.createdAt;
  const finishedAt = view.finishedAt ?? task.updatedAt;
  const model: SessionEvent = {
    type: 'run.model',
    runId: view.instruction,
    model: task.profile.model ?? task.profile.name,
    ...(task.profile.id ? { profileId: task.profile.id } : {}),
    at: startedAt,
  };
  const settled: SessionEvent = {
    type: 'run.settled',
    runId: view.instruction,
    status: accountingStatusOf(view.status),
    usage: {
      inputTokens: Math.max(
        0,
        reported.inputTokens - reported.cachedInputTokens - reported.cacheWriteInputTokens,
      ),
      outputTokens: reported.outputTokens,
      cacheReadTokens: reported.cachedInputTokens,
      cacheWriteTokens: reported.cacheWriteInputTokens,
      turns: 1,
      wallMs: Math.max(0, finishedAt - startedAt),
    },
    steps: 1,
    at: finishedAt,
  };
  const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
  await owner.log.append([model, settled]);
}

function accountingStatusOf(status: TurnView['status']): 'ok' | 'error' | 'interrupted' {
  if (status === 'completed') {
    return 'ok';
  }
  return status === 'cancelled' ? 'interrupted' : 'error';
}

/**
 * 一轮收场时该补的那几帧：收束还开着的工具调用，再把每条消息定稿。
 *
 * **正文里的文件链接在这里也要认领一遍**——流式那一路只在 `done` 那一帧扫过，而被中止
 * 或没有 `done` 的消息走不到那儿。来源是模型正文，因此按 `mention` 那一档核（缺省即是）。
 */
async function settledFrames(
  task: ExternalTask,
  view: TurnView,
  files: (task: ExternalTask, instruction: string, paths: readonly string[]) => Promise<boolean>,
): Promise<AgentEvent[]> {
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
  return events;
}

/**
 * 预览没生成时那条提示。**带稳定 `code`**：界面与用例认它，不认措辞——文案随时可能
 * 被润色，而按文案认的用例一次合法润色就会红（`CLAUDE.md`：测行为不测表现层）。
 */
function previewSkippedNotice(file: string, error: unknown): AgentEvent {
  return {
    type: 'notice',
    level: 'warn',
    code: EXTERNAL_FILE_NOTICE_CODE,
    message: externalFileNoticeOf(file, error),
  };
}

/**
 * 记录 / 文件 / 文本三条出口。**导出只为机检**：`files` 的去重是一条纯内部纪律，
 * 摘掉它整仓一条用例都不会红（实测），而它守的正是用户屏幕上那一串重复警告。
 */
export function presentationIo(options: Options) {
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
  /**
   * 同一个文件失败过就不再重复播报。
   *
   * 一次真实执行里 8 个文件被写了 90 次，屏幕上于是排了 24 条一模一样的警告
   * （实测数据在 `diagnosis-file-echo.md`）。**说一遍是交代，说二十四遍是噪音**，
   * 而它们中间夹着的正是用户真正要读的那些回复。
   *
   * 说几遍的判据住在 `external-file-notice.ts`，一句话：轮次内一律一遍，
   * **不重新做点什么就不会变的那一类按任务收口**，可重试原因每轮重来。
   * 「不会变」的判据不是原因本身，而是「有没有证据表明情况变了」——完整论证在那边。
   */
  const notices = createFileNoticeGate();
  async function files(
    task: ExternalTask,
    instruction: string,
    paths: readonly string[],
    provenance: ExternalFileProvenance = 'mention',
  ) {
    let succeeded = true;
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    for (const file of new Set(paths)) {
      try {
        const published = await publishExternalFile(owner, task, instruction, file, provenance);
        if (published) {
          // 这次成功了：清掉它攒下的静态记录，判据见 `createFileNoticeGate`。
          notices.forgetFile(task.id, published.source, provenance);
          await record(task, [
            published.event,
            ...(published.supersedes
              ? [artifactSupersededEvent(published.supersedes, published.id)]
              : []),
          ]);
        }
      } catch (error) {
        succeeded = false;
        if (!notices.shouldWarn(task.id, instruction, file, error, provenance)) {
          continue;
        }
        await record(task, [previewSkippedNotice(file, error)]);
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

  return { record, files, text, forget: (instruction: string) => notices.forgetTurn(instruction) };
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
