import type { SessionContext, SessionEvent } from '@topos/core';
import type { AgentEvent, ToolKind } from '@topos/core/protocol';
import {
  createProviderPresentation,
  externalFileMessage,
  externalMessageEvent,
  type ExternalTask,
  type TaskEvent,
  type TaskJournal,
  type ProviderEvent,
} from '@topos/plugin-external-agent';

export async function readExternalHistory(journal: Pick<TaskJournal, 'read'>, task: ExternalTask) {
  const records: { seq: number; event: TaskEvent }[] = [];
  let after = 0;
  for (;;) {
    const batch = await journal.read(task, after);
    if (batch.length === 0) {
      return records;
    }
    const last = batch.at(-1)!.seq;
    if (last <= after) {
      throw new Error('外部日志读取游标未前进。');
    }
    records.push(...batch);
    after = last;
  }
}
interface RecoveryPort {
  readonly openSession: (workspace: string, session: string) => Promise<SessionContext>;
  readonly record: (task: ExternalTask, events: readonly AgentEvent[]) => Promise<void>;
  readonly files: (
    task: ExternalTask,
    instruction: string,
    files: readonly string[],
  ) => Promise<boolean>;
}
export async function restoreExternalPresentation(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  port: RecoveryPort,
) {
  const owner = await port.openSession(task.workspaceId, task.ownerSessionId);
  const logged = (await owner.log.records()).map((row) => row.value);
  if (task.status === 'interrupted') {
    await port.record(task, interruptedFrames(task, logged, records));
  }
  // 新版已经在写入完成时收录；旧版按已记录文件事实补入口，不重放任何指令。
  if (
    logged.some(
      (value) =>
        value.type === 'extension' &&
        ((value.extType === 'topos.external-agent.files-restored' &&
          value.payload.taskId === task.id) ||
          (value.extType === 'topos.external-agent.result' &&
            value.payload.taskId === task.id &&
            value.payload.presentationRecorded === true)),
    )
  ) {
    return;
  }
  const mapper = createProviderPresentation(task.profile.provider, task.id);
  let succeeded = true;
  for (const { event } of records) {
    const provider = event.data as ProviderEvent | undefined;
    if (event.kind === 'provider' && provider?.kind === 'observation') {
      const files = mapper.observe(provider.data).files;
      if (files.length) {
        succeeded = (await port.files(task, event.instructionId ?? task.id, files)) && succeeded;
      }
    }
  }
  if (succeeded) {
    await owner.log.append([
      {
        type: 'extension',
        extType: 'topos.external-agent.files-restored',
        at: Date.now(),
        payload: { taskId: task.id },
      },
    ]);
  }
}
function interruptedFrames(
  task: ExternalTask,
  logged: readonly SessionEvent[],
  records: readonly { event: TaskEvent }[],
): AgentEvent[] {
  const tools = new Map<string, { name: string; kind: ToolKind }>();
  const finishedMessages = new Set<string>();
  for (const value of logged) {
    if (
      value.type !== 'extension' ||
      value.extType !== 'topos.external-agent.frame' ||
      value.payload.taskId !== task.id
    ) {
      continue;
    }
    const frame = value.payload.event as AgentEvent;
    if (frame.type === 'tool.started' || frame.type === 'tool.pending') {
      tools.set(frame.callId, {
        name: frame.name,
        kind: frame.type === 'tool.started' ? frame.kind : 'other',
      });
    } else if (frame.type === 'tool.finished') {
      tools.delete(frame.callId);
    }
    const finished = finishedMessageId(frame);
    if (finished !== undefined) {
      finishedMessages.add(finished);
    }
  }
  const events: AgentEvent[] = [...tools].map(([callId, tool]) => ({
    type: 'tool.finished',
    callId,
    ...tool,
    status: 'cancelled',
  }));
  const texts = new Map<string, string>();
  const settled = new Set([
    ...records
      .filter(({ event }) => event.kind === 'result')
      .map(({ event }) => event.instructionId),
    ...logged.flatMap((value) =>
      value.type === 'extension' &&
      value.extType === 'topos.external-agent.result' &&
      value.payload.taskId === task.id
        ? [value.payload.instructionId]
        : [],
    ),
  ]);
  for (const { event } of records) {
    const provider = event.data as ProviderEvent | undefined;
    if (
      event.kind === 'provider' &&
      provider?.kind === 'text' &&
      !settled.has(event.instructionId)
    ) {
      const id = `${event.instructionId ?? task.id}:${provider.messageId ?? 'answer'}`;
      texts.set(id, (texts.get(id) ?? '') + provider.text);
    }
  }
  for (const [id, text] of texts) {
    if (!finishedMessages.has(id)) {
      events.push(
        externalMessageEvent(
          id,
          task.profile.name,
          externalFileMessage(text),
          true,
          true,
          'cancelled',
        ),
      );
    }
  }
  return events;
}

function finishedMessageId(frame: AgentEvent): string | undefined {
  if (frame.type !== '$unknown' || typeof frame.payload !== 'object' || frame.payload === null) {
    return undefined;
  }
  const payload = frame.payload as Record<string, unknown>;
  return payload.done === true && typeof payload.messageId === 'string'
    ? payload.messageId
    : undefined;
}
