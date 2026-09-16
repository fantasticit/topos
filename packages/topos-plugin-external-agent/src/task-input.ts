import { EXTERNAL_LANGUAGE_DIRECTIVE } from './conversation-context.js';
import type { ContextPacket, SessionContinuity } from './context-packet.js';
import type { TaskExecutionContext } from './task-execution.js';
import type { ExternalTask, ExternalTurnSummary, TaskInstruction } from './task-types.js';
import type { ProviderResult, ProviderEvent } from './ports.js';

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
): Promise<{ task: ExternalTask; prompt: string }> {
  const { options, repository } = context;
  const packet =
    task.delivery === 'conversation' && options.contextPacket
      ? await options.contextPacket(task, instruction.text, continuity)
      : undefined;
  const body =
    packet?.prompt ??
    (task.delivery === 'conversation' && options.conversationPrompt
      ? await options.conversationPrompt(task, instruction.text)
      : instruction.text);
  const prompt = `${body}\n\n${EXTERNAL_LANGUAGE_DIRECTIVE}`;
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
          version: (latest.observation?.version ?? 0) + 1,
          generation: packet?.generation ?? 0,
          instructionId: instruction.id,
          phase: continuity === 'resumed' ? 'resuming' : 'starting',
          health: 'unknown',
          lastActivityAt: Date.now(),
          sent: { characters: prompt.length, bytes: Buffer.byteLength(prompt, 'utf8') },
        },
        turns: [
          ...(latest.turns ?? []),
          {
            id: instruction.id,
            text: instruction.text,
            at: Date.now(),
            input,
            status: 'running',
            delivery: { status: 'prepared', at: Date.now() },
            ...(completePacket ? { contextPacket: completePacket } : {}),
          },
        ],
      },
      { kind: 'state', at: Date.now() },
    ),
  );
  return { task: updated, prompt };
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
        ...(packet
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
