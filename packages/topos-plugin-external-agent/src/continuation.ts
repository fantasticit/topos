import { randomUUID } from 'node:crypto';
import type { SessionContext } from '@topos/core';
import { readExternalConfig } from './config.js';
import {
  continuationPolicyOf,
  continuationReason,
  currentContextMeasurement,
} from './continuation-policy.js';
import type { ContinuationRecord } from './continuation-types.js';
import type { ExternalManager } from './task-manager.js';
import type { ExternalTask, TaskInstruction } from './task-types.js';
import { generateSummary, SummaryFailure } from './continuation-summary.js';

export function continuationPreparation(
  manager: ExternalManager,
  openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>,
) {
  return async (task: ExternalTask, instruction: TaskInstruction, signal: AbortSignal) => {
    const unfinished = task.continuations?.at(-1);
    if (unfinished?.status === 'summarizing') {
      return settleContinuation(manager, task, instruction, signal, {
        ...unfinished,
        status: 'fallback',
        reason: 'recovery',
        error: '上次摘要被中断，已使用记录恢复，没有重复执行旧指令。',
      });
    }
    const reason = await reasonFor(manager, task, instruction);
    if (!reason) {
      return task;
    }
    const session = await openSession(task.workspaceId, task.ownerSessionId);
    const records = await session.log.records();
    const previous = [...(task.continuations ?? [])]
      .reverse()
      .find((entry) => entry.summary)?.summary;
    const entry: ContinuationRecord = {
      id: randomUUID(),
      at: Date.now(),
      sourceSessionId: task.providerSessionId!,
      sourceGeneration: task.contextDelivery?.generation ?? task.observation?.generation ?? 0,
      completedTurns: task.turns?.filter((turn) => turn.status === 'completed').length ?? 0,
      coveredThroughSeq: Math.min(records.at(-1)?.seq ?? 0, task.contextDelivery?.throughSeq ?? 0),
      status: 'summarizing',
      reason,
      ...(previous ? { previousSummary: previous } : {}),
    };
    const current = await manager.repository.patch(task.id, {
      continuations: [...(task.continuations ?? []), entry],
      ...(task.observation
        ? {
            observation: {
              ...task.observation,
              phase: 'summarizing',
              version: task.observation.version + 1,
            },
          }
        : {}),
    });
    let settled: ContinuationRecord;
    try {
      const generated = await generateSummary(manager, current, entry, signal);
      settled = {
        ...entry,
        status: 'ready',
        summary: await manager.options.journal.result(generated.text),
        ...(generated.usage ? { usage: generated.usage } : {}),
      };
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      settled = {
        ...entry,
        status: 'fallback',
        ...(error instanceof SummaryFailure && error.usage ? { usage: error.usage } : {}),
        error: error instanceof Error ? error.message : '摘要未能生成。',
      };
    }
    return settleContinuation(manager, task, instruction, signal, settled);
  };
}

async function reasonFor(
  manager: ExternalManager,
  task: ExternalTask,
  instruction: TaskInstruction,
) {
  const policy = continuationPolicyOf(
    (await readExternalConfig(manager.options.docs)).continuation,
  );
  let reason: ContinuationRecord['reason'] | undefined = continuationReason(task, policy);
  if (
    !reason &&
    policy.enabled &&
    task.providerSessionId &&
    !task.deliveryBlocked &&
    !task.continuationPaused
  ) {
    const previous = currentContextMeasurement(task);
    const capacity = previous?.capacity;
    const input = previous?.contextUsed ?? previous?.latestInput;
    if (input && capacity && capacity.value > 0 && input.generation === capacity.generation) {
      const preview = await manager.options.contextPacket?.(task, instruction.text, 'resumed');
      const estimated = Math.ceil(
        Buffer.byteLength(preview?.prompt ?? instruction.text, 'utf8') / 3,
      );
      if (input.value + estimated >= capacity.value * policy.rotateRatio) {
        reason = 'input-budget';
      }
    }
  }
  return reason;
}

async function settleContinuation(
  manager: ExternalManager,
  task: ExternalTask,
  instruction: TaskInstruction,
  signal: AbortSignal,
  settled: ContinuationRecord,
) {
  return manager.repository.mutate(task.id, async (latest) => {
    if (signal.aborted || latest.current?.id !== instruction.id || latest.status !== 'running') {
      throw new Error('续接已取消。');
    }
    const next = { ...latest };
    delete next.providerSessionId;
    return manager.repository.save(
      {
        ...next,
        continuations: (latest.continuations ?? []).map((one) =>
          one.id === settled.id ? settled : one,
        ),
        ...(latest.observation
          ? {
              observation: {
                version: latest.observation.version + 1,
                instructionId: instruction.id,
                generation: settled.sourceGeneration + 1,
                phase: 'rebuilding',
                health: 'unknown',
                lastActivityAt: Date.now(),
              },
            }
          : {}),
        updatedAt: Date.now(),
        revision: latest.revision + 1,
      },
      { kind: 'state', at: Date.now() },
    );
  });
}
