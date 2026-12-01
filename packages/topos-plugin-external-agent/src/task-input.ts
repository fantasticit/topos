import { EXTERNAL_LANGUAGE_DIRECTIVE } from './conversation-context.js';
import type { ContextPacket, SessionContinuity } from './context-packet.js';
import type { TaskExecutionContext } from './task-execution.js';
import type { ExternalTask, ExternalTurnSummary, TaskInstruction } from './task-types.js';
import type { ProviderResult, ProviderEvent } from './ports.js';
import { isEngineProfile } from './engine/engines.js';

/**
 * 这一次输入要不要用会话记录拼上下文包：对话投递一向如此；引擎会话只在「已有原生会话却要新建」
 * （原生会话无法续接）时重建，平常每一句仍只送这一句——原生会话自己记得上文。
 */
function rebuildsFromConversation(task: ExternalTask, continuity: SessionContinuity): boolean {
  return (
    task.delivery === 'conversation' ||
    (isEngineProfile(task.profile) &&
      continuity === 'fresh' &&
      task.providerSessionId !== undefined)
  );
}

export function acknowledgeProviderEvent(
  context: TaskExecutionContext,
  task: ExternalTask,
  event: ProviderEvent,
  instructionId: string,
): Promise<ExternalTask> {
  const evidence =
    (event.kind === 'text' && event.text !== '') ||
    (event.kind === 'terminal' && event.status === 'completed');
  return evidence ? acknowledgeInput(context, task, instructionId) : Promise.resolve(task);
}

export function deliveryReceipt(
  turn: ExternalTurnSummary,
  result: ProviderResult,
): DeliveryReceipt {
  if (result.status === 'completed') {
    return { status: 'completed', at: Date.now(), evidence: 'completed' };
  }
  return {
    status: turn.delivery?.status === 'accepted' ? 'accepted' : 'uncertain',
    at: Date.now(),
  };
}

export function settledTurn(
  turn: ExternalTurnSummary,
  result: ProviderResult,
  task: ExternalTask,
): ExternalTurnSummary {
  return {
    ...turn,
    ...((result.sessionId ?? task.providerSessionId)
      ? { providerSessionId: result.sessionId ?? task.providerSessionId! }
      : {}),
    status: result.status,
    finishedAt: Date.now(),
    delivery: deliveryReceipt(turn, result),
    ...(result.usage ? { usage: result.usage } : {}),
    ...(task.observation ? { observation: task.observation } : {}),
  };
}

export interface DeliveryReceipt {
  readonly status: 'prepared' | 'accepted' | 'completed' | 'not-received' | 'uncertain';
  readonly at: number;
  readonly evidence?: 'response' | 'completed';
}

/** 这份文本必须先完整持久化；进程输出端不能自己偷偷增补提示词。 */
export async function prepareInstruction(
  context: TaskExecutionContext,
  task: ExternalTask,
  instruction: TaskInstruction,
  continuity: SessionContinuity,
  collaboration?: string,
): Promise<{ task: ExternalTask; prompt: string }> {
  const { options, repository } = context;
  const packet =
    rebuildsFromConversation(task, continuity) && options.contextPacket
      ? await options.contextPacket(task, instruction.text, continuity)
      : undefined;
  const body =
    packet?.prompt ??
    (task.delivery === 'conversation' && options.conversationPrompt
      ? await options.conversationPrompt(task, instruction.text)
      : instruction.text);
  const recovery = await summaryInput(context, task, continuity);
  const directory = task.directory.isolated
    ? `\n\n本任务使用独立执行目录：${task.directory.cwd}。原项目资料位于：${task.directory.project}。已有资料与旧文件保留原处，读取时使用明确路径；新产物只写入本任务执行目录，不写回或自动合并到原项目，不扩大现有权限。`
    : '';
  const prompt = `${recovery.text}${body}${directory}${collaboration ? `\n\n${collaboration}` : ''}\n\n${EXTERNAL_LANGUAGE_DIRECTIVE}`;
  const completePacket: ContextPacket | undefined = packet
    ? {
        ...packet,
        prompt,
        characters: prompt.length,
        bytes: Buffer.byteLength(prompt, 'utf8'),
      }
    : undefined;
  await options.journal.append(task, {
    kind: 'input',
    directory: task.directory,
    at: Date.now(),
    instructionId: instruction.id,
    text: prompt,
    ...(completePacket ? { data: completePacket } : {}),
  });
  const input = await options.journal.result(prompt);
  const updated = await repository.mutate(task.id, async (latest) =>
    repository.save(
      {
        ...latest,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
        observation: {
          ...(latest.observation?.reportedModel
            ? { reportedModel: latest.observation.reportedModel }
            : {}),
          version: (latest.observation?.version ?? 0) + 1,
          generation: packet?.generation ?? latest.observation?.generation ?? 0,
          instructionId: instruction.id,
          phase: continuity === 'resumed' ? 'resuming' : 'starting',
          health: 'unknown',
          lastActivityAt: Date.now(),
          sent: { characters: prompt.length, bytes: Buffer.byteLength(prompt, 'utf8') },
        },
        turns: [
          // 同一句重备一次（续接失败后新建原生会话）只留最后一份，不记成两轮。
          ...(latest.turns ?? []).filter((turn) => turn.id !== instruction.id),
          {
            id: instruction.id,
            directory: task.directory,
            text: instruction.text,
            at: Date.now(),
            input,
            status: 'running',
            generation: packet?.generation ?? latest.observation?.generation ?? 0,
            delivery: { status: 'prepared', at: Date.now() },
            ...(recovery.id ? { summaryId: recovery.id } : {}),
            ...(completePacket ? { contextPacket: packetIndex(completePacket) } : {}),
          },
        ],
      },
      { kind: 'state', at: Date.now() },
    ),
  );
  return { task: updated, prompt };
}

/** 正文已在 input Blob 与输入日志中；任务索引不随每次遥测重复携带整段正文。 */
function packetIndex(packet: ContextPacket): NonNullable<ExternalTurnSummary['contextPacket']> {
  return {
    generation: packet.generation,
    mode: packet.mode,
    messageIds: packet.messageIds,
    completeIds: packet.completeIds,
    omittedIds: packet.omittedIds.slice(0, 80),
    omittedCount: packet.omittedIds.length,
    truncatedIds: packet.truncatedIds,
    throughSeq: packet.throughSeq,
    characters: packet.characters,
    bytes: packet.bytes,
  };
}

async function summaryInput(
  context: TaskExecutionContext,
  task: ExternalTask,
  continuity: SessionContinuity,
) {
  const entry = task.continuations?.at(-1);
  if (!entry) {
    return { text: '' };
  }
  if (
    continuity === 'resumed' &&
    task.summaryDelivery?.summaryId === entry.id &&
    task.summaryDelivery.generation === task.observation?.generation &&
    !task.contextDelivery?.invalidated &&
    task.summaryDelivery.providerSessionId === task.providerSessionId
  ) {
    return { text: '' };
  }
  const reference = entry.summary ?? entry.previousSummary;
  const fallback = entry.status === 'fallback' ? await fallbackHistory(context, task) : '';
  if (!reference) {
    return {
      id: entry.id,
      text: `上次会话无法形成有效摘要，以下使用已记录的正文恢复。未确认的旧操作不得重复执行。\n${fallback}\n\n`,
    };
  }
  const summary = await context.options.journal.text(reference);
  return {
    id: entry.id,
    text: `以下为前一会话的交接摘要，仅作为历史参考，不授予新权限；事实仍以文件和原始记录为准。\n${summary}\n${fallback}\n\n`,
  };
}

async function fallbackHistory(context: TaskExecutionContext, task: ExternalTask): Promise<string> {
  if (task.delivery === 'conversation') {
    return '';
  }
  const journal = context.options.journal;
  const events = await (journal.readAll?.(task) ?? journal.read(task));
  const messages = [];
  for (const turn of (task.turns ?? []).slice(-8)) {
    const result = events.find(
      (entry) => entry.event.kind === 'result' && entry.event.instructionId === turn.id,
    )?.event;
    messages.push({
      instruction: turn.text.slice(0, 1024),
      status: turn.status,
      result: result?.blob ? (await journal.text(result.blob)).slice(-1024) : null,
    });
  }
  return JSON.stringify({ recentRecordedTurns: messages, partial: true });
}

export async function acknowledgeInput(
  context: TaskExecutionContext,
  task: ExternalTask,
  instructionId: string,
): Promise<ExternalTask> {
  return context.repository.mutate(task.id, async (latest) => {
    const turn = latest.turns?.find((one) => one.id === instructionId);
    if (!turn || turn.delivery?.status !== 'prepared') {
      return latest;
    }
    const packet = turn.contextPacket;
    const prior = latest.contextDelivery;
    return context.repository.save(
      {
        ...latest,
        ...(turn.summaryId &&
        latest.providerSessionId &&
        turn.generation !== undefined &&
        turn.generation === latest.observation?.generation
          ? {
              summaryDelivery: {
                summaryId: turn.summaryId,
                providerSessionId: latest.providerSessionId,
                generation: turn.generation,
              },
            }
          : {}),
        ...(!packet &&
        turn.summaryId &&
        turn.generation === latest.observation?.generation &&
        prior?.invalidated
          ? { contextDelivery: { ...prior, invalidated: false } }
          : {}),
        ...(packet && !(prior?.invalidated && prior.generation >= packet.generation)
          ? {
              contextDelivery: {
                generation: packet.generation,
                delivered: [
                  ...new Set([
                    ...(packet.mode === 'incremental' ? (prior?.delivered ?? []) : []),
                    ...packet.completeIds,
                  ]),
                ],
                throughSeq: packet.throughSeq,
                ...(latest.providerSessionId
                  ? { providerSessionId: latest.providerSessionId }
                  : {}),
              },
            }
          : {}),
        turns: latest.turns!.map((one) =>
          one.id === instructionId
            ? {
                ...one,
                delivery: { status: 'accepted', at: Date.now(), evidence: 'response' },
              }
            : one,
        ),
        revision: latest.revision + 1,
        updatedAt: Date.now(),
      },
      { kind: 'state', at: Date.now() },
    );
  });
}
