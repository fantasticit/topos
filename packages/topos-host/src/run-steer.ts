/**
 * **插话（U08 / I3、E6）的宿主落点**：运行进行中交上来的一句，并进当前这一轮，而不是排到下一轮。
 *
 * 每一轮起跑时由执行方登记自己收不收插话（{@link openSteering}）：
 *
 *  - **自带 agent**：插话先进平台队列、带 `delivery: 'steer'`（界面据它画「将在当前步骤结束后并入
 *    本轮」，并沿用队列项的撤下），由 core 的插话源在下一次模型调用之前取走（{@link takeSteers}）。
 *  - **插件按轮认领的一轮**：认领者交回了 `steer` 就当场转交；它答不收（执行方此刻接不住）即回
 *    `accepted: false`，由调用方改走排队。
 *
 * 这一轮收场（相位离开在飞档）时登记作废，没来得及取走的插话改成普通排队，由收尾照常放行
 * （{@link closeSteering}）。宿主不认识任何执行方：收不收只看登记，没有按插件的分支。
 */
import { randomUUID } from 'node:crypto';

import type { ModelVisibleEvent } from '@topos/core';
import { createServerJournal, REPLAY_NOTICE_CODES, type ServerJournal } from '@topos/core/protocol';

import type { ToposHost } from './host.js';
import type { QueuedInput, SessionPhase } from './types.js';

/** 插件执行方收下的那一句。 */
export interface SteerDelivery {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly inputId?: string;
}

/** 插话沿用的那几格：这一轮的档位与模型。 */
type SteerBase = Pick<
  QueuedInput,
  'sandboxMode' | 'modelProfileId' | 'modelGroupId' | 'selectedModel' | 'thinkingSnapshot'
>;

export type SteerTarget =
  | {
      /** 自带 agent：插话经平台队列交给 core 的插话源。 */
      readonly kind: 'loop';
      /** 这一轮的那份提交：插话沿用它的档位与模型，这一轮先收场时按它排队。 */
      readonly base: SteerBase;
      readonly journal: ServerJournal;
    }
  | {
      /** 插件执行方：当场转交，答不收即由调用方改走排队。 */
      readonly kind: 'plugin';
      readonly deliver: (input: SteerDelivery) => Promise<boolean>;
      /** 这一轮的呈现帧所用的那本账；没有（整会话持有）即单发一帧。 */
      readonly journal: () => ServerJournal | undefined;
    };

const targets = new WeakMap<ToposHost, Map<string, SteerTarget>>();

function tableOf(host: ToposHost): Map<string, SteerTarget> {
  let table = targets.get(host);
  if (table === undefined) {
    table = new Map();
    targets.set(host, table);
  }
  return table;
}

function inFlight(phase: SessionPhase): boolean {
  return phase === 'running' || phase === 'needs-input';
}

/** 这一轮起跑：登记执行方收插话。须在发 `running` 之前，状态信封才带得上 `steerable`。 */
export function openSteering(host: ToposHost, sessionId: string, target: SteerTarget): void {
  tableOf(host).set(sessionId, target);
}

/** 状态信封上那一格：在飞、且这一轮登记过收插话。 */
export function steerableOf(host: ToposHost, sessionId: string, phase: SessionPhase): boolean {
  return inFlight(phase) && tableOf(host).has(sessionId);
}

/**
 * 相位离开在飞档：登记作废，没取走的插话改成普通排队（位置不动），队列快照随之重发。
 * 由发相位的那一处调用（`envelope.ts` 的 `publishStatus`），先于收尾放行队列。
 */
export function closeSteering(host: ToposHost, sessionId: string, phase: SessionPhase): void {
  if (inFlight(phase) || !tableOf(host).delete(sessionId)) {
    return;
  }
  if (host.sessions.settleSteers(sessionId)) {
    host.emitQueue(sessionId);
  }
}

function steerNotice(text: string, at: number) {
  return {
    type: 'notice' as const,
    level: 'info' as const,
    code: REPLAY_NOTICE_CODES.user,
    message: text,
    at,
    delivery: 'steer' as const,
  };
}

/**
 * core 插话源（自带 agent 那一档）：取走排着的插话，在这一轮的帧序里发出用户那一句，交回给
 * 循环落盘并进入下一次模型调用。
 */
export function takeSteers(host: ToposHost, sessionId: string): readonly ModelVisibleEvent[] {
  const target = tableOf(host).get(sessionId);
  const taken = host.sessions.takeSteers(sessionId);
  if (taken.length === 0) {
    return [];
  }
  host.emitQueue(sessionId);
  return taken.map((input) => {
    if (target?.kind === 'loop') {
      host.emitFrame(sessionId, target.journal.event(steerNotice(input.text, input.at)));
    }
    return {
      type: 'user.message',
      text: input.text,
      at: input.at,
      delivery: 'steer',
      ...(input.inputId === undefined ? {} : { inputId: input.inputId }),
    };
  });
}

/**
 * 自带 agent 那一档的插话：沿用这一轮的档位与模型（白名单），换上这一句；附件、附注、认领状态与
 * 预批准一律不带。
 */
function steerInputOf(base: SteerBase, text: string, inputId: string | undefined): QueuedInput {
  return {
    id: inputId ?? randomUUID(),
    at: Date.now(),
    text,
    delivery: 'steer',
    inputId,
    sandboxMode: base.sandboxMode,
    modelProfileId: base.modelProfileId,
    ...(base.modelGroupId === undefined ? {} : { modelGroupId: base.modelGroupId }),
    ...(base.selectedModel === undefined ? {} : { selectedModel: base.selectedModel }),
    ...(base.thinkingSnapshot === undefined ? {} : { thinkingSnapshot: base.thinkingSnapshot }),
  };
}

/**
 * `session.steer`：这一轮收插话就收下并答 `accepted: true`；不在飞、执行方没登记或答不收即
 * `accepted: false`，什么都不写——调用方据此改走普通提交（排队）。
 */
export async function steerSession(
  host: ToposHost,
  sessionId: string,
  text: string,
  inputId?: string,
): Promise<{ readonly accepted: boolean }> {
  const record = host.sessions.get(sessionId);
  const target = tableOf(host).get(sessionId);
  if (
    record === undefined ||
    target === undefined ||
    !inFlight(record.phase) ||
    text.trim() === ''
  ) {
    return { accepted: false };
  }
  if (target.kind === 'loop') {
    host.sessions.enqueue(sessionId, steerInputOf(target.base, text, inputId));
    host.emitQueue(sessionId);
    return { accepted: true };
  }
  const at = Date.now();
  const delivery = {
    id: inputId ?? randomUUID(),
    text,
    at,
    ...(inputId === undefined ? {} : { inputId }),
  };
  let accepted = false;
  try {
    accepted = await target.deliver(delivery);
  } catch {
    accepted = false;
  }
  if (accepted && tableOf(host).get(sessionId) === target) {
    // 没有这一轮的账（整会话持有）就单发一帧，运行标识与任何一次真实运行都不同名（同 `userTurnFrame`）。
    const journal = target.journal() ?? createServerJournal({ runId: `user-${randomUUID()}` });
    host.emitFrame(sessionId, journal.event(steerNotice(text, at)));
  }
  return { accepted };
}
