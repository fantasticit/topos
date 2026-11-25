import {
  createRegistry,
  openSessionLog,
  recoverPendingToolPresentations,
  replayEvents,
  SESSION_EVENT_APPENDED,
  toolPresentationMaterializationSnapshot,
  type StoredRecord,
  type SessionEvent,
  type WorkspaceContext,
} from '@topos/core';
import {
  createServerJournal,
  MATERIALIZATION_PENDING_NOTICE_CODE,
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE,
} from '@topos/core/protocol';

import { deliverEnvelope, deliverScopedEnvelope } from './envelope.js';
import { memoryReceiptKeys, receivedMaterializations } from './presentation-recovery-receipts.js';
import type { HistoryReplaySnapshot } from './history-replay.js';
import type { ToposHost } from './host.js';
import type { AgentEnvelope } from './types.js';

type Target = (envelope: AgentEnvelope) => void;
type MaterializationState = HistoryReplaySnapshot['materializationStatus'] | 'failure';
type DeliveryResult = 'active' | 'detached' | 'failed';

interface AttachHandshake {
  readonly token: symbol;
  readonly target: Target;
  readonly cursor: HistoryReplaySnapshot;
  readonly position: ListenerPosition;
  readonly receiptKeys: ReadonlySet<string>;
  deliveredThrough: number;
  deliveredState?: MaterializationState;
}

interface ListenerPosition {
  tail: number;
  materializationStatus: HistoryReplaySnapshot['materializationStatus'];
  attached: boolean;
  readonly receiptKeys: Set<string>;
  token?: symbol;
}

type RecoveryResult =
  | { readonly status: 'ready'; readonly workspace: WorkspaceContext }
  | { readonly status: 'failed' | 'missing' };

export interface PresentationRecoveryDeps {
  readonly workspaceIdOf: (sessionId: string) => string | null;
  readonly workspaceOf: (workspaceId: string) => Promise<WorkspaceContext>;
  readonly broadcast: (
    sessionId: string,
    envelope: AgentEnvelope,
    accepts?: (target: Target) => boolean,
  ) => readonly Target[];
  readonly targeted: (target: Target, envelope: AgentEnvelope) => boolean;
  readonly diagnose: (message: string) => void;
}

export interface PresentationRecoveryCoordinator {
  broadcast(
    listeners: Iterable<Target>,
    attached: ReadonlyMap<Target, ReadonlySet<string>>,
    sessionId: string,
    envelope: AgentEnvelope,
    accepts?: (target: Target) => boolean,
  ): readonly Target[];
  deliverMemory(sessionId: string, target: Target, frames: readonly unknown[]): void;
  replayed(sessionId: string, target: Target, snapshot: HistoryReplaySnapshot | undefined): void;
  schedule(sessionId: string, target: Target, memoryFrames?: readonly unknown[]): Promise<void>;
  detach(sessionId: string, target: Target): void;
  detachAll(sessionIds: Iterable<string>, target: Target): void;
  dispose(): Promise<void>;
}

function projectionEnvelope(
  sessionId: string,
  records: readonly StoredRecord<SessionEvent>[],
): AgentEnvelope {
  const journal = createServerJournal({
    runId: `materialization-${sessionId}-${String(records[1]?.seq ?? 0)}`,
  });
  const frames = replayEvents(records).map((event) => journal.event(event));
  return { type: 'frames', sessionId, frames };
}

function stateEnvelope(sessionId: string, status: MaterializationState): AgentEnvelope {
  let code = MATERIALIZATION_PENDING_NOTICE_CODE;
  let level: 'info' | 'warn' = 'warn';
  let message = '会话记录仍在恢复展示信息；恢复完成前不会显示或继续处理。';
  if (status === 'recovered') {
    code = MATERIALIZATION_RECOVERED_NOTICE_CODE;
    level = 'info';
    message = '会话记录的展示信息已恢复完成。';
  } else if (status === 'conflict' || status === 'failure') {
    code = MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE;
    message = '会话展示信息无法安全恢复。请保留当前会话；诊断日志已记录原因。';
  }
  const journal = createServerJournal({ runId: `materialization-state-${sessionId}` });
  return {
    type: 'frame',
    sessionId,
    frame: journal.event({ type: 'notice', level, code, message }),
  };
}

class DefaultPresentationRecoveryCoordinator implements PresentationRecoveryCoordinator {
  private readonly inFlight = new Map<string, Promise<RecoveryResult>>();
  private readonly handshakes = new Map<string, Set<AttachHandshake>>();
  private readonly positions = new WeakMap<Target, Map<string, ListenerPosition>>();
  private readonly activeTasks = new WeakMap<Target, Map<string, Promise<void>>>();
  private readonly pending = new Set<Promise<void>>();
  private disposed = false;

  constructor(private readonly deps: PresentationRecoveryDeps) {}

  broadcast(
    listeners: Iterable<Target>,
    attached: ReadonlyMap<Target, ReadonlySet<string>>,
    sessionId: string,
    envelope: AgentEnvelope,
    accepts?: (target: Target) => boolean,
  ): readonly Target[] {
    const targets = deliverScopedEnvelope(listeners, attached, sessionId, envelope, accepts);
    this.delivered(sessionId, targets, envelope);
    return targets;
  }

  deliverMemory(sessionId: string, target: Target, frames: readonly unknown[]): void {
    const envelope = { type: 'frames' as const, sessionId, frames };
    if (frames.length > 0 && this.deps.targeted(target, envelope)) {
      this.delivered(sessionId, [target], envelope);
    }
  }

  private delivered(sessionId: string, targets: readonly Target[], envelope: AgentEnvelope): void {
    let frames: readonly unknown[] = [];
    if (envelope.type === 'frames') {
      frames = envelope.frames;
    }
    if (envelope.type === 'frame') {
      frames = [envelope.frame];
    }
    const keys = memoryReceiptKeys(frames);
    for (const target of targets) {
      const position = this.positionOf(target, sessionId);
      keys.forEach((key) => position.receiptKeys.add(key));
    }
  }

  replayed(sessionId: string, target: Target, snapshot: HistoryReplaySnapshot | undefined): void {
    if (snapshot === undefined) {
      return;
    }
    const position = this.positionOf(target, sessionId);
    if (snapshot.tail >= position.tail) {
      position.tail = snapshot.tail;
      position.materializationStatus = snapshot.materializationStatus;
    }
  }

  schedule(
    sessionId: string,
    target: Target,
    memoryFrames: readonly unknown[] = [],
  ): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    const activeForTarget = this.activeTasks.get(target);
    const activeTask = activeForTarget?.get(sessionId);
    if (activeTask !== undefined) {
      return activeTask;
    }
    const handshake = this.openHandshake(sessionId, target, memoryFrames);
    const existing = this.inFlight.get(sessionId);
    const recovery = existing ?? this.recover(sessionId);
    if (existing === undefined) {
      this.inFlight.set(
        sessionId,
        recovery.finally(() => {
          this.inFlight.delete(sessionId);
        }),
      );
    }
    const task = recovery
      .then((result) =>
        result.status === 'ready'
          ? this.acknowledge(sessionId, handshake, result.workspace)
          : undefined,
      )
      .finally(() => {
        this.closeHandshake(sessionId, handshake);
        if (this.activeTasks.get(target)?.get(sessionId) === task) {
          this.activeTasks.get(target)?.delete(sessionId);
        }
      });
    const targetTasks = activeForTarget ?? new Map<string, Promise<void>>();
    targetTasks.set(sessionId, task);
    this.activeTasks.set(target, targetTasks);
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task));
    return task;
  }

  detach(sessionId: string, target: Target): void {
    const position = this.positions.get(target)?.get(sessionId);
    if (position !== undefined) {
      position.attached = false;
      delete position.token;
    }
    const handshake = [...(this.handshakes.get(sessionId) ?? [])].find(
      (one) => one.target === target,
    );
    if (handshake !== undefined) {
      this.closeHandshake(sessionId, handshake);
    }
    this.activeTasks.get(target)?.delete(sessionId);
  }

  detachAll(sessionIds: Iterable<string>, target: Target): void {
    for (const sessionId of sessionIds) {
      this.detach(sessionId, target);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.handshakes.clear();
    await Promise.allSettled([...this.pending]);
  }

  private openHandshake(
    sessionId: string,
    target: Target,
    memoryFrames: readonly unknown[],
  ): AttachHandshake {
    const position = this.positionOf(target, sessionId);
    position.attached = true;
    position.token ??= Symbol(sessionId);
    memoryReceiptKeys(memoryFrames).forEach((key) => position.receiptKeys.add(key));
    const handshake: AttachHandshake = {
      token: position.token,
      target,
      cursor: {
        tail: position.tail,
        materializationStatus: position.materializationStatus,
      },
      position,
      receiptKeys: position.receiptKeys,
      deliveredThrough: position.tail,
    };
    const active = this.handshakes.get(sessionId) ?? new Set<AttachHandshake>();
    active.add(handshake);
    this.handshakes.set(sessionId, active);
    return handshake;
  }

  private positionOf(target: Target, sessionId: string): ListenerPosition {
    const positions = this.positions.get(target) ?? new Map<string, ListenerPosition>();
    const position =
      positions.get(sessionId) ??
      ({
        tail: 0,
        materializationStatus: 'none',
        attached: false,
        receiptKeys: new Set<string>(),
      } satisfies ListenerPosition);
    positions.set(sessionId, position);
    this.positions.set(target, positions);
    return position;
  }

  private closeHandshake(sessionId: string, handshake: AttachHandshake): void {
    const active = this.handshakes.get(sessionId);
    if (active?.has(handshake) === true) {
      active.delete(handshake);
    }
    if (active?.size === 0) {
      this.handshakes.delete(sessionId);
    }
  }

  private broadcastProjection(
    sessionId: string,
    records: readonly StoredRecord<SessionEvent>[],
    allRecords: readonly StoredRecord<SessionEvent>[],
  ): void {
    if (this.disposed) {
      return;
    }
    const through = records.at(-1)?.seq ?? 0;
    const skipped: Target[] = [];
    const delivered = this.deps.broadcast(
      sessionId,
      projectionEnvelope(sessionId, records),
      (target) => {
        const received = receivedMaterializations(
          allRecords,
          [records],
          this.positionOf(target, sessionId).receiptKeys,
        );
        if (received.has(through)) {
          skipped.push(target);
          return false;
        }
        return true;
      },
    );
    for (const target of [...delivered, ...skipped]) {
      const position = this.positionOf(target, sessionId);
      position.tail = Math.max(position.tail, through);
      this.handshakes.get(sessionId)?.forEach((one) => {
        if (one.target === target) {
          one.deliveredThrough = Math.max(one.deliveredThrough, through);
        }
      });
    }
  }

  private broadcastState(sessionId: string, status: MaterializationState): void {
    if (this.disposed) {
      return;
    }
    const delivered = this.deps.broadcast(sessionId, stateEnvelope(sessionId, status));
    for (const target of delivered) {
      const position = this.positionOf(target, sessionId);
      if (status !== 'failure') {
        position.materializationStatus = status;
      }
      this.handshakes.get(sessionId)?.forEach((one) => {
        if (one.target === target) {
          one.deliveredState = status;
        }
      });
    }
  }

  private async recover(sessionId: string): Promise<RecoveryResult> {
    const workspaceId = this.deps.workspaceIdOf(sessionId);
    if (workspaceId === null || this.disposed) {
      return { status: 'missing' };
    }
    try {
      const workspace = await this.deps.workspaceOf(workspaceId);
      if (this.disposed) {
        return { status: 'missing' };
      }
      const registry = createRegistry();
      const batches: (readonly StoredRecord<SessionEvent>[])[] = [];
      registry.events.on(SESSION_EVENT_APPENDED, ({ records }) => {
        batches.push(records);
      });
      const log = openSessionLog({ store: workspace.events, sessionId, events: registry.events });
      let recovered = false;
      try {
        await recoverPendingToolPresentations({
          log,
          events: () => {
            recovered = true;
          },
        });
      } finally {
        // 完成批次需要原运行的归属；部分成功后失败也交付已落盘的批次。
        if (batches.length > 0) {
          const records = await log.records();
          batches.forEach((batch) => this.broadcastProjection(sessionId, batch, records));
        }
      }
      if (recovered) {
        this.broadcastState(sessionId, 'recovered');
      }
      return { status: 'ready', workspace };
    } catch (error: unknown) {
      if (this.disposed) {
        return { status: 'missing' };
      }
      const detail = error instanceof Error ? error.message : String(error);
      this.deps.diagnose(`会话 ${sessionId} 的展示信息恢复失败：${detail}`);
      this.broadcastState(sessionId, 'failure');
      return { status: 'failed' };
    }
  }

  private async acknowledge(
    sessionId: string,
    handshake: AttachHandshake,
    workspace: WorkspaceContext,
  ): Promise<void> {
    if (!this.handshakeIsActive(sessionId, handshake)) {
      return;
    }
    try {
      const records = await openSessionLog({ store: workspace.events, sessionId }).records();
      const snapshot = toolPresentationMaterializationSnapshot(records);
      const cursor = Math.max(handshake.cursor.tail, handshake.deliveredThrough);
      const received = receivedMaterializations(
        records,
        snapshot.completedBatches,
        handshake.receiptKeys,
      );
      if (snapshot.status !== 'conflict') {
        for (const batch of snapshot.completedBatches) {
          const through = batch.at(-1)?.seq ?? 0;
          if (through > cursor && !received.has(through)) {
            const delivery = this.deliverTargeted(
              sessionId,
              handshake,
              projectionEnvelope(sessionId, batch),
            );
            if (delivery !== 'failed') {
              handshake.position.tail = Math.max(handshake.position.tail, through);
            }
            if (delivery !== 'active') {
              return;
            }
          }
        }
      }
      this.acknowledgeState(sessionId, handshake, snapshot.status);
      if (this.handshakeIsActive(sessionId, handshake)) {
        handshake.position.tail = Math.max(handshake.position.tail, records.at(-1)?.seq ?? 0);
        handshake.position.materializationStatus = snapshot.status;
      }
    } catch (error: unknown) {
      if (this.disposed) {
        return;
      }
      const detail = error instanceof Error ? error.message : String(error);
      this.deps.diagnose(`会话 ${sessionId} 的展示信息状态确认失败：${detail}`);
      this.deliverTargeted(sessionId, handshake, stateEnvelope(sessionId, 'failure'));
    }
  }

  private acknowledgeState(
    sessionId: string,
    handshake: AttachHandshake,
    status: HistoryReplaySnapshot['materializationStatus'],
  ): void {
    const replayState = handshake.cursor.materializationStatus;
    if (
      replayState !== 'none' &&
      replayState !== 'recovered' &&
      handshake.deliveredState === undefined
    ) {
      const delivery = this.deliverTargeted(sessionId, handshake, stateEnvelope(sessionId, status));
      if (delivery !== 'failed') {
        handshake.position.materializationStatus = status;
      }
    }
  }

  private deliverTargeted(
    sessionId: string,
    handshake: AttachHandshake,
    envelope: AgentEnvelope,
  ): DeliveryResult {
    if (!this.handshakeIsActive(sessionId, handshake)) {
      return 'failed';
    }
    const delivered = this.deps.targeted(handshake.target, envelope);
    if (!delivered) {
      return 'failed';
    }
    return this.handshakeIsActive(sessionId, handshake) ? 'active' : 'detached';
  }

  private handshakeIsActive(sessionId: string, handshake: AttachHandshake): boolean {
    if (this.disposed) {
      return false;
    }
    return (
      handshake.position.attached &&
      handshake.position.token === handshake.token &&
      [...(this.handshakes.get(sessionId) ?? [])].some((one) => one.token === handshake.token)
    );
  }
}

export function createPresentationRecoveryCoordinator(
  deps: PresentationRecoveryDeps,
): PresentationRecoveryCoordinator {
  return new DefaultPresentationRecoveryCoordinator(deps);
}

export function createHostPresentationRecovery(host: ToposHost): PresentationRecoveryCoordinator {
  return createPresentationRecoveryCoordinator({
    workspaceIdOf: (sessionId) =>
      host.sessions.get(sessionId)?.workspaceId ?? host.selectedWorkspaceId,
    workspaceOf: (workspaceId) => host.workspaceOf(workspaceId),
    broadcast: (sessionId, envelope, accepts) => host.deliverScoped(sessionId, envelope, accepts),
    targeted: (target, envelope) => deliverEnvelope(target, envelope),
    diagnose: (message) => process.stderr.write(`[topos-host] ${message}\n`),
  });
}
