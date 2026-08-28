import {
  AGENT_PRE_STEP,
  AGENT_TURN_STOPPING,
  combineDisposers,
  type Disposer,
  type RunContext,
} from '@topos/core';

import { MEMORY_CONTEXT_EVENT, type MemoryContextEvent } from './events.js';
import { memoryIdentityOf } from './identity.js';
import type { MemoryProposalInput, MemoryProposalSource } from './proposals.js';
import type { MemoryRecord, MemoryRepository } from './types.js';

export const MEMORY_ORGANIZER_PROMPT_VERSION = 'memory-organizer/1';
export const MEMORY_PROPOSAL_ASSIGNEE_KIND = 'topos.memory.proposal';

export interface MemoryOrganizerInput {
  readonly userText: string;
  readonly assistantText: string;
  readonly relatedMemories: readonly MemoryRecord[];
  readonly source: MemoryProposalSource;
}

export interface MemoryOrganizer {
  organize(
    input: MemoryOrganizerInput,
    signal?: AbortSignal,
  ): Promise<readonly MemoryProposalInput[]>;
}

/** 组合根必须把输入完整写进持久工作项后才可返回。 */
export interface MemoryProposalScheduler {
  schedule(input: MemoryOrganizerInput): Promise<void>;
}

export interface AttachMemoryOrganizerOptions {
  readonly run: RunContext;
  readonly repository: MemoryRepository;
  readonly scheduler: MemoryProposalScheduler;
  readonly promptVersion?: string | undefined;
  readonly onNotice?: ((notice: { code: string; message: string }) => void) | undefined;
}

interface TurnEvidence {
  readonly userText: string;
  readonly assistantText: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly context?: MemoryContextEvent | undefined;
}

function eventOf(value: unknown): MemoryContextEvent | undefined {
  return typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'extension' &&
    'extType' in value &&
    value.extType === MEMORY_CONTEXT_EVENT
    ? (value as MemoryContextEvent)
    : undefined;
}

async function evidenceOf(
  options: AttachMemoryOrganizerOptions,
  turnId: string,
  boundary: number | undefined,
) {
  if (boundary === undefined) {
    return undefined;
  }
  const slice = [];
  for await (const record of options.run.session.log.read(boundary)) {
    slice.push(record);
  }
  const context = [...slice]
    .reverse()
    .map((record) => eventOf(record.value))
    .find((event) => event?.payload.turnId === turnId);
  const users = slice.filter((record) => record.value.type === 'user.message');
  const assistants = slice.filter(
    (record) => record.value.type === 'assistant.message' && (record.value.text ?? '') !== '',
  );
  const first = users[0];
  const last = assistants.at(-1);
  if (first === undefined || last === undefined) {
    return undefined;
  }
  return {
    userText: users.map((record) => (record.value as { text: string }).text).join('\n'),
    assistantText: (last.value as { text?: string }).text as string,
    fromSeq: first.seq,
    toSeq: last.seq,
    ...(context === undefined ? {} : { context }),
  } satisfies TurnEvidence;
}

async function relatedMemories(
  repository: MemoryRepository,
  context: MemoryContextEvent | undefined,
): Promise<readonly MemoryRecord[]> {
  if (context === undefined) {
    return [];
  }
  if (repository.get === undefined) {
    const wanted = new Map(
      context.payload.records.map((record) => [memoryIdentityOf(record), record.revision]),
    );
    const scopes = [...new Set(context.payload.records.map((record) => record.scope))];
    const records = (await Promise.all(scopes.map((scope) => repository.list(scope)))).flat();
    return records.filter((record) => wanted.get(memoryIdentityOf(record)) === record.revision);
  }
  const hydrated = await Promise.all(
    context.payload.records.map((reference) => repository.get?.(reference.scope, reference.id)),
  );
  return hydrated.filter(
    (record, index): record is MemoryRecord =>
      record !== undefined &&
      record !== null &&
      record.revision === context.payload.records[index]?.revision,
  );
}

/** 成功轮次只负责排入可恢复工作项；本拦截器从不直接调用整理模型。 */
export function attachMemoryOrganizer(options: AttachMemoryOrganizerOptions): Disposer {
  const events = options.run.session.workspace.process.registry.events;
  const boundaries = new Map<string, number>();
  const capture = events.use(AGENT_PRE_STEP, async (payload, next) => {
    if (payload.runId === options.run.runId && payload.stepIndex === 0) {
      const turnId = `${payload.runId}:${payload.turnIndex}`;
      if (!boundaries.has(turnId)) {
        boundaries.set(turnId, await options.run.session.log.lastSeq());
      }
    }
    return next();
  });
  const schedule = events.use(AGENT_TURN_STOPPING, async (payload, next) => {
    if (payload.runId !== options.run.runId) {
      return next();
    }
    const turnId = `${payload.runId}:${payload.turnIndex}`;
    if (payload.outcome !== 'completed' || payload.steps === 0) {
      boundaries.delete(turnId);
      return next();
    }
    try {
      const evidence = await evidenceOf(options, turnId, boundaries.get(turnId));
      if (evidence !== undefined) {
        await options.scheduler.schedule({
          userText: evidence.userText,
          assistantText: evidence.assistantText,
          relatedMemories: await relatedMemories(options.repository, evidence.context),
          source: {
            sessionId: payload.sessionId,
            runId: payload.runId,
            fromSeq: evidence.fromSeq,
            toSeq: evidence.toSeq,
            promptVersion: options.promptVersion ?? MEMORY_ORGANIZER_PROMPT_VERSION,
          },
        });
      }
    } catch (error) {
      options.onNotice?.({
        code: 'topos.memory.organizer-schedule-failed',
        message: `记忆候选整理未能排入后台任务：${
          error instanceof Error ? error.message : String(error)
        }。本轮正式记忆没有改变。`,
      });
    }
    boundaries.delete(turnId);
    return next();
  });
  return combineDisposers(capture, schedule);
}
