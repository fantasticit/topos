import type { SessionEvent } from '@topos/core';
import type { AgentEvent, ToolKind } from '@topos/core/protocol';
import { externalFileMessage, externalFilePaths } from './file-message.js';
import type { ExternalPresentationOptions } from './live-presentation.js';
import { externalMessageEvent } from './conversation-message.js';
import { createProviderPresentation, providerThought } from './presentation.js';
import type { ProviderEvent } from './ports.js';
import { taskAtInstruction } from './task-directory.js';
import type { ExternalTask, TaskEvent } from './task-types.js';

/** 从任务日志补齐展示事实；只通过宿主提供的持久化与文件端口产生副作用。 */
export async function restorePresentationFiles(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  port: ExternalPresentationOptions,
): Promise<void> {
  const owner = await port.openSession(task.workspaceId, task.ownerSessionId);
  const logged = (await owner.log.records()).map((row) => row.value);
  await port.record(task, thinkingFrames(task, records, logged));
  if (task.status === 'interrupted') {
    await port.record(task, interruptedFrames(task, logged, records));
  }
  if (hasRecoveryMarker(task, logged)) {
    return;
  }
  const succeeded = await restoreRecordedFiles(task, records, logged, port);
  if (succeeded) {
    await owner.log.append([
      {
        type: 'extension',
        extType: 'topos.external-agent.files-restored-v9',
        at: Date.now(),
        payload: { taskId: task.id },
      },
    ]);
  }
}

function hasRecoveryMarker(task: ExternalTask, logged: readonly SessionEvent[]): boolean {
  return logged.some(
    (value) =>
      value.type === 'extension' &&
      value.extType === 'topos.external-agent.files-restored-v9' &&
      value.payload.taskId === task.id,
  );
}

async function restoreRecordedFiles(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  logged: readonly SessionEvent[],
  port: ExternalPresentationOptions,
): Promise<boolean> {
  const textByTurn = new Map<string, string>();
  const mappers = new Map<string, ReturnType<typeof createProviderPresentation>>();
  const started = startedToolCalls(logged);
  const repaired: AgentEvent[] = [];
  let succeeded = true;
  for (const { event } of records) {
    const provider = event.data as ProviderEvent | undefined;
    if (event.kind === 'provider' && provider?.kind === 'text') {
      const id = event.instructionId ?? task.id;
      textByTurn.set(id, `${textByTurn.get(id) ?? ''}${provider.text}`);
    }
    if (event.kind !== 'provider' || provider?.kind !== 'observation') {
      continue;
    }
    const instruction = event.instructionId ?? task.id;
    const mapper = presentationMapper(mappers, task, instruction);
    const projected = mapper.observe(provider.data);
    repaired.push(
      ...projected.events.filter(
        (frame) => 'callId' in frame && !started.has(frame.callId) && frame.type !== 'tool.pending',
      ),
    );
    if (projected.files.length > 0) {
      succeeded =
        (await port.files(
          taskAtInstruction(task, instruction),
          instruction,
          projected.files,
          'write',
        )) && succeeded;
    }
  }
  await port.record(task, repaired);
  for (const [instruction, text] of textByTurn) {
    const paths = externalFilePaths(text);
    if (paths.length > 0) {
      succeeded =
        (await port.files(taskAtInstruction(task, instruction), instruction, paths)) && succeeded;
    }
  }
  return succeeded;
}

function presentationMapper(
  mappers: Map<string, ReturnType<typeof createProviderPresentation>>,
  task: ExternalTask,
  instruction: string,
): ReturnType<typeof createProviderPresentation> {
  const present = mappers.get(instruction);
  if (present !== undefined) {
    return present;
  }
  const created = createProviderPresentation(task.profile.provider, instruction);
  mappers.set(instruction, created);
  return created;
}

function startedToolCalls(logged: readonly SessionEvent[]): Set<string> {
  return new Set(
    logged.flatMap((event) => {
      if (event.type !== 'extension' || event.extType !== 'topos.external-agent.frame') {
        return [];
      }
      const frame = event.payload.event as AgentEvent;
      return frame?.type === 'tool.started' ? [frame.callId] : [];
    }),
  );
}

function interruptedFrames(
  task: ExternalTask,
  logged: readonly SessionEvent[],
  records: readonly { event: TaskEvent }[],
): AgentEvent[] {
  const tools = unfinishedTools(task, logged);
  const finishedMessages = finishedMessagesOf(task, logged);
  const events: AgentEvent[] = [...tools].map(([callId, tool]) => ({
    type: 'tool.finished',
    callId,
    ...tool,
    status: 'cancelled',
  }));
  events.push(...interruptedStateFrames(task, logged, finishedMessages));
  const settled = settledInstructions(task, records, logged);
  for (const [id, text] of unfinishedTexts(task, records, settled)) {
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

function unfinishedTools(
  task: ExternalTask,
  logged: readonly SessionEvent[],
): Map<string, { name: string; kind: ToolKind }> {
  const tools = new Map<string, { name: string; kind: ToolKind }>();
  for (const frame of taskFrames(task, logged)) {
    if (frame.type === 'tool.started' || frame.type === 'tool.pending') {
      tools.set(frame.callId, {
        name: frame.name,
        kind: frame.type === 'tool.started' ? frame.kind : 'other',
      });
    } else if (frame.type === 'tool.finished') {
      tools.delete(frame.callId);
    }
  }
  return tools;
}

function finishedMessagesOf(task: ExternalTask, logged: readonly SessionEvent[]): Set<string> {
  return new Set(
    taskFrames(task, logged).flatMap((frame) => {
      const id = finishedMessageId(frame);
      return id === undefined ? [] : [id];
    }),
  );
}

function settledInstructions(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  logged: readonly SessionEvent[],
): Set<string | undefined> {
  const values: Array<string | undefined> = [
    ...records
      .filter(({ event }) => event.kind === 'result')
      .map(({ event }) => event.instructionId),
    ...logged.flatMap((value) =>
      value.type === 'extension' &&
      value.extType === 'topos.external-agent.result' &&
      value.payload.taskId === task.id &&
      (typeof value.payload.instructionId === 'string' || value.payload.instructionId === undefined)
        ? [value.payload.instructionId]
        : [],
    ),
  ];
  return new Set(values);
}

function unfinishedTexts(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  settled: ReadonlySet<string | undefined>,
): Map<string, string> {
  const texts = new Map<string, string>();
  for (const { event } of records) {
    const provider = event.data as ProviderEvent | undefined;
    if (
      event.kind !== 'provider' ||
      provider?.kind !== 'text' ||
      settled.has(event.instructionId)
    ) {
      continue;
    }
    const id = `${event.instructionId ?? task.id}:${provider.messageId ?? 'answer'}`;
    texts.set(id, `${texts.get(id) ?? ''}${provider.text}`);
  }
  return texts;
}

function interruptedStateFrames(
  task: ExternalTask,
  logged: readonly SessionEvent[],
  finished: ReadonlySet<string>,
): AgentEvent[] {
  const ids = new Set<string>();
  for (const frame of taskFrames(task, logged)) {
    if (frame.type !== '$unknown' || typeof frame.payload !== 'object' || frame.payload === null) {
      continue;
    }
    const id = (frame.payload as Record<string, unknown>).messageId;
    if (typeof id === 'string' && id.endsWith(':__topos_state') && !finished.has(id)) {
      ids.add(id);
    }
  }
  return [...ids].map((id) =>
    externalMessageEvent(id, task.profile.name, '', true, true, 'cancelled'),
  );
}

function thinkingFrames(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  logged: readonly SessionEvent[],
): AgentEvent[] {
  const present = finishedThinkingMessages(logged);
  const thoughts = new Map<string, string[]>();
  const statuses = new Map<string, string>();
  for (const { event } of records) {
    const id = event.instructionId ?? task.id;
    if (event.kind === 'result') {
      statuses.set(id, String((event.data as { status?: string })?.status ?? task.status));
    }
    const provider = event.data as ProviderEvent | undefined;
    if (event.kind !== 'provider' || provider?.kind !== 'observation') {
      continue;
    }
    const text = providerThought(provider.data);
    if (text !== undefined) {
      thoughts.set(id, [...(thoughts.get(id) ?? []), text]);
    }
  }
  return [...thoughts].flatMap(([id, chunks]) => {
    const messageId = `${id}:__topos_thinking`;
    return present.has(messageId)
      ? []
      : [
          externalMessageEvent(
            messageId,
            task.profile.name,
            chunks.join(''),
            true,
            true,
            statuses.get(id) ?? task.status,
            'thinking',
          ),
        ];
  });
}

function taskFrames(task: ExternalTask, logged: readonly SessionEvent[]): AgentEvent[] {
  return logged.flatMap((value) => {
    if (
      value.type !== 'extension' ||
      value.extType !== 'topos.external-agent.frame' ||
      value.payload.taskId !== task.id
    ) {
      return [];
    }
    return [value.payload.event as AgentEvent];
  });
}

function finishedThinkingMessages(logged: readonly SessionEvent[]): Set<unknown> {
  return new Set(
    logged.flatMap((event) => {
      if (event.type !== 'extension' || event.extType !== 'topos.external-agent.frame') {
        return [];
      }
      const frame = event.payload.event as AgentEvent;
      if (
        frame?.type !== '$unknown' ||
        typeof frame.payload !== 'object' ||
        frame.payload === null
      ) {
        return [];
      }
      const payload = frame.payload as Record<string, unknown>;
      return payload.channel === 'thinking' && payload.done === true ? [payload.messageId] : [];
    }),
  );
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
