import {
  MODEL_PROJECTION_RECEIPT_TYPE,
  UI_PRESENTATION_RECEIPT_TYPE,
  type ProjectionReceiptV1,
} from '@topos/core/protocol';
import {
  canonicalSessionEventDigest,
  type ExtensionEvent,
  type SessionEvent,
  type SessionId,
  type SessionLog,
  type StoredRecord,
} from '@topos/core';

import { assertCapturedCompatCapsule, type CapturedCompatCapsule } from './compat-capsule.js';
import { loadCompatProjectionRules, projectCompatEvent } from './compat-projection.js';
import {
  assertLegacyOwnershipRegistry,
  type LegacyOwnershipRegistry,
} from './legacy-ownership-registry.js';

const preparedSources = new WeakSet<object>();

export type CompatMaterializationErrorCode =
  | 'COMPAT_MATERIALIZATION_INVALID'
  | 'COMPAT_OWNERSHIP_UNPROVEN'
  | 'COMPAT_OWNER_MISMATCH'
  | 'COMPAT_CAPSULE_IDENTITY_MISMATCH'
  | 'COMPAT_TARGET_DIGEST_MISMATCH';

export class CompatMaterializationError extends Error {
  constructor(
    readonly code: CompatMaterializationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CompatMaterializationError';
  }
}

export interface PreparedCompatMaterialization {
  readonly ownerId: string;
  readonly claimedEventTypes: readonly string[];
  readonly projectorVersion: string;
  readonly compatDigest: `sha256:${string}`;
}

interface PreparedCompatMaterializationInternal extends PreparedCompatMaterialization {
  readonly rules: Awaited<ReturnType<typeof loadCompatProjectionRules>>;
}

export interface PrepareCompatMaterializationInput {
  readonly ownership: LegacyOwnershipRegistry;
  readonly capsule: CapturedCompatCapsule;
  readonly ownerId: string;
  readonly claimedEventTypes: readonly string[];
}

export interface CompatMaterializationTarget {
  readonly sessionId: SessionId;
  readonly record: StoredRecord<SessionEvent>;
  readonly targetEventDigest: string;
}

export interface CompatMaterializationPlan {
  readonly ownerId: string;
  readonly targetSeq: number;
  readonly targetEventDigest: string;
  readonly receipts: readonly ExtensionEvent[];
}

function fail(code: CompatMaterializationErrorCode, message: string): never {
  throw new CompatMaterializationError(code, message);
}

function assertedEventTypes(eventTypes: readonly string[]): readonly string[] {
  if (
    eventTypes.length === 0 ||
    eventTypes.some((eventType) => eventType === '' || eventType !== eventType.trim()) ||
    new Set(eventTypes).size !== eventTypes.length
  ) {
    return fail('COMPAT_MATERIALIZATION_INVALID', '历史兼容事件 claim 集必须非空、规范且无重复。');
  }
  return Object.freeze([...eventTypes]);
}

function assertClaim(
  claim: ReturnType<Awaited<ReturnType<LegacyOwnershipRegistry['snapshot']>>['claimOf']>,
  eventType: string,
  ownerId: string,
  capsule: CapturedCompatCapsule,
): void {
  if (claim === undefined) {
    fail('COMPAT_OWNERSHIP_UNPROVEN', `历史事件 ${eventType} 没有已验证 ownership claim。`);
  }
  if (claim.owner.kind !== 'plugin' || claim.owner.pluginId !== ownerId) {
    fail('COMPAT_OWNER_MISMATCH', `历史事件 ${eventType} 的 owner 与物化来源不一致。`);
  }
  if (
    claim.compatVersion !== capsule.identity.version ||
    claim.compatDigest !== capsule.identity.digest
  ) {
    fail(
      'COMPAT_CAPSULE_IDENTITY_MISMATCH',
      `历史事件 ${eventType} 的 ownership claim 与捕获 capsule identity 不一致。`,
    );
  }
}

export async function prepareCompatMaterialization(
  input: PrepareCompatMaterializationInput,
): Promise<PreparedCompatMaterialization> {
  assertLegacyOwnershipRegistry(input.ownership);
  assertCapturedCompatCapsule(input.capsule);
  if (input.ownerId === '' || input.ownerId !== input.ownerId.trim()) {
    return fail('COMPAT_MATERIALIZATION_INVALID', '历史兼容 owner identity 必须规范且非空。');
  }
  if (input.capsule.ownerId !== input.ownerId) {
    return fail('COMPAT_OWNER_MISMATCH', '历史兼容 capsule 的捕获 owner 与物化来源不一致。');
  }
  const eventTypes = assertedEventTypes(input.claimedEventTypes);
  const ownership = await input.ownership.snapshot();
  for (const eventType of eventTypes) {
    assertClaim(ownership.claimOf('event', eventType), eventType, input.ownerId, input.capsule);
  }
  const rules = await loadCompatProjectionRules(input.capsule, eventTypes);
  const prepared = Object.freeze({
    ownerId: input.ownerId,
    claimedEventTypes: eventTypes,
    projectorVersion: input.capsule.identity.version,
    compatDigest: input.capsule.identity.digest as `sha256:${string}`,
    rules,
  });
  preparedSources.add(prepared);
  return prepared;
}

function assertedPrepared(
  prepared: PreparedCompatMaterialization,
): PreparedCompatMaterializationInternal {
  if (!preparedSources.has(prepared)) {
    return fail(
      'COMPAT_MATERIALIZATION_INVALID',
      '历史兼容物化来源必须由权威 claim 与捕获 capsule 对账产生。',
    );
  }
  return prepared as PreparedCompatMaterializationInternal;
}

function receiptEvents(
  prepared: PreparedCompatMaterializationInternal,
  target: CompatMaterializationTarget,
  event: ExtensionEvent,
): readonly ExtensionEvent[] {
  const result = projectCompatEvent(prepared.rules, event);
  const identity = {
    version: 1 as const,
    sessionId: target.sessionId,
    targetSeq: target.record.seq,
    targetEventDigest: target.targetEventDigest,
    projectorVersion: prepared.projectorVersion,
    compatDigest: prepared.compatDigest,
  };
  const model: ProjectionReceiptV1 = {
    ...identity,
    type: MODEL_PROJECTION_RECEIPT_TYPE,
    receiptKind: 'model-projection',
    projection: result.model,
  };
  const ui: ProjectionReceiptV1 = {
    ...identity,
    type: UI_PRESENTATION_RECEIPT_TYPE,
    receiptKind: 'ui-presentation',
    presentation: result.ui,
  };
  return Object.freeze([
    Object.freeze({
      type: 'extension' as const,
      extType: MODEL_PROJECTION_RECEIPT_TYPE,
      payload: Object.freeze(model),
    }),
    Object.freeze({
      type: 'extension' as const,
      extType: UI_PRESENTATION_RECEIPT_TYPE,
      payload: Object.freeze(ui),
    }),
  ]);
}

export function createCompatMaterializationPlan(
  preparedSource: PreparedCompatMaterialization,
  target: CompatMaterializationTarget,
): CompatMaterializationPlan {
  const prepared = assertedPrepared(preparedSource);
  if (
    !Number.isSafeInteger(target.record.seq) ||
    target.record.seq < 1 ||
    target.sessionId === '' ||
    target.record.value.type !== 'extension' ||
    !prepared.claimedEventTypes.includes(target.record.value.extType)
  ) {
    return fail(
      'COMPAT_MATERIALIZATION_INVALID',
      '历史兼容物化目标身份无效或不属于已验证 claim 集。',
    );
  }
  const digest = canonicalSessionEventDigest(target.record.value);
  if (target.targetEventDigest !== digest) {
    return fail('COMPAT_TARGET_DIGEST_MISMATCH', '历史兼容物化目标事件摘要不匹配。');
  }
  return Object.freeze({
    ownerId: prepared.ownerId,
    targetSeq: target.record.seq,
    targetEventDigest: digest,
    receipts: receiptEvents(prepared, target, target.record.value),
  });
}

export function appendCompatMaterializedEvent(
  prepared: PreparedCompatMaterialization,
  log: SessionLog,
  event: ExtensionEvent,
): Promise<{ from: number; to: number }> {
  assertedPrepared(prepared);
  return log.appendStaged([event], (range) => {
    if (range.from !== range.to) {
      return fail('COMPAT_MATERIALIZATION_INVALID', '单事件物化取得了非单点序号区间。');
    }
    const plan = createCompatMaterializationPlan(prepared, {
      sessionId: log.sessionId,
      record: { seq: range.from, value: event },
      targetEventDigest: canonicalSessionEventDigest(event),
    });
    return plan.receipts;
  });
}
