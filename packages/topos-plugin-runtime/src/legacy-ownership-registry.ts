import { StoreError, type EventStore } from '@topos/core';
import {
  parseSignedLegacyOwnershipProof,
  type LegacyOwnershipClaim,
  type SignedLegacyOwnershipProof,
} from '@topos/plugin-contract';

import {
  type LegacyOwnershipTrustKey,
  type VerifiedLegacyOwnershipProof,
  verifyLegacyOwnershipProof,
} from './legacy-ownership-proof.js';

const OWNERSHIP_STREAM = 'claims-v1';
declare const LEGACY_OWNERSHIP_REGISTRY: unique symbol;
const trustedRegistries = new WeakSet<object>();

export interface LegacyOwnershipProofImported {
  readonly type: 'legacy.ownership-proof.imported';
  readonly proofDigest: string;
  readonly proof: SignedLegacyOwnershipProof;
}

export interface LegacyOwnershipReference {
  readonly kind: LegacyOwnershipClaim['kind'];
  readonly id: string;
}

interface IndexedClaim {
  readonly claim: LegacyOwnershipClaim;
  readonly proof: SignedLegacyOwnershipProof;
}

interface OwnershipIndex {
  readonly claims: Map<string, IndexedClaim>;
  readonly pluginCapsules: Map<string, PluginCapsuleIdentity>;
}

interface PluginCapsuleIdentity {
  readonly version: string;
  readonly digest: string;
}

export interface LegacyOwnershipSnapshot {
  claimOf(kind: LegacyOwnershipClaim['kind'], id: string): LegacyOwnershipClaim | undefined;
  proofOf(kind: LegacyOwnershipClaim['kind'], id: string): SignedLegacyOwnershipProof | undefined;
}

export interface LegacyOwnershipRegistry {
  readonly [LEGACY_OWNERSHIP_REGISTRY]: true;
  import(proof: SignedLegacyOwnershipProof): Promise<LegacyOwnershipSnapshot>;
  importMany(proofs: readonly SignedLegacyOwnershipProof[]): Promise<LegacyOwnershipSnapshot>;
  snapshot(): Promise<LegacyOwnershipSnapshot>;
  eventCount(): Promise<number>;
}

export function assertLegacyOwnershipRegistry(
  registry: LegacyOwnershipRegistry,
): asserts registry is LegacyOwnershipRegistry {
  if (!trustedRegistries.has(registry)) {
    throw new TypeError('legacy ownership registry 必须由 package factory 创建。');
  }
}

export class LegacyOwnershipRegistryCorruptError extends Error {
  readonly code = 'LEGACY_OWNERSHIP_REGISTRY_CORRUPT';

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'LegacyOwnershipRegistryCorruptError';
  }
}

export class LegacyOwnershipConflictError extends Error {
  readonly code = 'LEGACY_OWNERSHIP_CONFLICT';

  constructor(kind: LegacyOwnershipClaim['kind'], id: string) {
    super(`历史${kind === 'event' ? '事件' : '工具'}标识 ${id} 的所有权 claim 冲突。`);
    this.name = 'LegacyOwnershipConflictError';
  }
}

function keyOf(claim: LegacyOwnershipReference): string {
  return `${claim.kind}:${claim.id}`;
}

function sameClaim(left: LegacyOwnershipClaim, right: LegacyOwnershipClaim): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function parseStoredEvent(value: unknown): LegacyOwnershipProofImported {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new TypeError('账本事件必须是对象。');
    }
    const raw = value as Record<string, unknown>;
    const keys = Object.keys(raw);
    if (
      keys.length !== 3 ||
      !keys.includes('type') ||
      !keys.includes('proofDigest') ||
      !keys.includes('proof')
    ) {
      throw new TypeError('账本事件字段不闭合。');
    }
    if (raw.type !== 'legacy.ownership-proof.imported') {
      throw new TypeError('账本事件 type 不受支持。');
    }
    if (typeof raw.proofDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(raw.proofDigest)) {
      throw new TypeError('账本事件 proofDigest 不是规范摘要。');
    }
    return Object.freeze({
      type: raw.type,
      proofDigest: raw.proofDigest,
      proof: parseSignedLegacyOwnershipProof(raw.proof),
    });
  } catch (error) {
    throw new LegacyOwnershipRegistryCorruptError('历史所有权账本事件 envelope 无效。', {
      cause: error,
    });
  }
}

function snapshotOf(index: ReadonlyMap<string, IndexedClaim>): LegacyOwnershipSnapshot {
  return Object.freeze({
    claimOf: (kind: LegacyOwnershipClaim['kind'], id: string) => index.get(`${kind}:${id}`)?.claim,
    proofOf: (kind: LegacyOwnershipClaim['kind'], id: string) => index.get(`${kind}:${id}`)?.proof,
  });
}

function addClaim(
  state: OwnershipIndex,
  claim: LegacyOwnershipClaim,
  proof: SignedLegacyOwnershipProof,
): void {
  if (claim.owner.kind === 'plugin') {
    const identity: PluginCapsuleIdentity = {
      version: claim.compatVersion,
      digest: claim.compatDigest,
    };
    const existingIdentity = state.pluginCapsules.get(claim.owner.pluginId);
    if (
      existingIdentity !== undefined &&
      (existingIdentity.version !== identity.version || existingIdentity.digest !== identity.digest)
    ) {
      throw new LegacyOwnershipConflictError(claim.kind, claim.id);
    }
    state.pluginCapsules.set(claim.owner.pluginId, identity);
  }
  const key = keyOf(claim);
  const existing = state.claims.get(key);
  if (existing !== undefined && !sameClaim(existing.claim, claim)) {
    throw new LegacyOwnershipConflictError(claim.kind, claim.id);
  }
  if (existing === undefined) {
    state.claims.set(key, { claim, proof });
  }
}

async function recordsOf(
  store: EventStore<LegacyOwnershipProofImported>,
): Promise<readonly LegacyOwnershipProofImported[]> {
  const records: LegacyOwnershipProofImported[] = [];
  for await (const record of store.read(OWNERSHIP_STREAM)) {
    records.push(parseStoredEvent(record.value));
  }
  return records;
}

function verifyStoredRecords(
  records: readonly LegacyOwnershipProofImported[],
  trustKey: LegacyOwnershipTrustKey,
): readonly VerifiedLegacyOwnershipProof[] {
  return records.map((event) => {
    let verified: VerifiedLegacyOwnershipProof;
    try {
      verified = verifyLegacyOwnershipProof(event.proof, trustKey);
    } catch (error) {
      throw new LegacyOwnershipRegistryCorruptError(
        `历史所有权账本含无法验证的 proof：${event.proof.keyId}。`,
        { cause: error },
      );
    }
    if (verified.proofDigest !== event.proofDigest) {
      throw new LegacyOwnershipRegistryCorruptError(
        '历史所有权账本的 proofDigest 与 proof 不一致。',
      );
    }
    return verified;
  });
}

function indexOf(proofs: readonly VerifiedLegacyOwnershipProof[]): OwnershipIndex {
  const state: OwnershipIndex = { claims: new Map(), pluginCapsules: new Map() };
  for (const verified of proofs) {
    for (const claim of verified.payload.claims) {
      addClaim(state, claim, verified.proof);
    }
  }
  return state;
}

function requireAtomicStore(store: EventStore<LegacyOwnershipProofImported>): {
  readonly appendIfTail: NonNullable<EventStore<LegacyOwnershipProofImported>['appendIfTail']>;
  readonly withLease: NonNullable<
    EventStore<LegacyOwnershipProofImported>['withStreamPublicationLease']
  >;
} {
  if (store.appendIfTail === undefined || store.withStreamPublicationLease === undefined) {
    throw new StoreError('INVALID_ARGUMENT', '历史所有权账本要求 CAS 与跨进程发布租约。');
  }
  return {
    appendIfTail: store.appendIfTail.bind(store),
    withLease: store.withStreamPublicationLease.bind(store),
  };
}

export function createLegacyOwnershipRegistry(
  store: EventStore<LegacyOwnershipProofImported>,
  trustKey: LegacyOwnershipTrustKey,
): LegacyOwnershipRegistry {
  const atomic = requireAtomicStore(store);

  const readSnapshot = async (): Promise<LegacyOwnershipSnapshot> =>
    snapshotOf(indexOf(verifyStoredRecords(await recordsOf(store), trustKey)).claims);

  const importOnce = async (
    proofs: readonly SignedLegacyOwnershipProof[],
  ): Promise<LegacyOwnershipSnapshot> =>
    atomic.withLease(OWNERSHIP_STREAM, async () => {
      const records = await recordsOf(store);
      const state = indexOf(verifyStoredRecords(records, trustKey));
      const verifiedProofs = proofs.map((proof) => verifyLegacyOwnershipProof(proof, trustKey));
      const knownDigests = new Set(records.map((event) => event.proofDigest));
      const pending: LegacyOwnershipProofImported[] = [];
      for (const verified of verifiedProofs) {
        let addsClaim = false;
        for (const claim of verified.payload.claims) {
          const existing = state.claims.get(keyOf(claim));
          if (existing !== undefined && !sameClaim(existing.claim, claim)) {
            throw new LegacyOwnershipConflictError(claim.kind, claim.id);
          }
          if (existing === undefined) {
            addsClaim = true;
            addClaim(state, claim, verified.proof);
          } else if (claim.owner.kind === 'plugin') {
            addClaim(state, claim, verified.proof);
          }
        }
        if (addsClaim && !knownDigests.has(verified.proofDigest)) {
          pending.push({
            type: 'legacy.ownership-proof.imported',
            proofDigest: verified.proofDigest,
            proof: verified.proof,
          });
          knownDigests.add(verified.proofDigest);
        }
      }
      if (pending.length > 0) {
        const tail = await store.lastSeq(OWNERSHIP_STREAM);
        await atomic.appendIfTail(OWNERSHIP_STREAM, tail, pending);
      }
      return snapshotOf(state.claims);
    });

  const importMany = async (
    proofs: readonly SignedLegacyOwnershipProof[],
  ): Promise<LegacyOwnershipSnapshot> => {
    for (;;) {
      try {
        return await importOnce(proofs);
      } catch (error) {
        if (!(error instanceof StoreError) || error.code !== 'WRITE_CONFLICT') {
          throw error;
        }
      }
    }
  };

  const registry = Object.freeze({
    import: async (proof: SignedLegacyOwnershipProof) => importMany([proof]),
    importMany,
    snapshot: readSnapshot,
    eventCount: () => store.lastSeq(OWNERSHIP_STREAM),
  }) as LegacyOwnershipRegistry;
  trustedRegistries.add(registry);
  return registry;
}

export async function exportLegacyOwnershipProofs(
  registry: LegacyOwnershipRegistry,
  references: readonly LegacyOwnershipReference[],
): Promise<readonly SignedLegacyOwnershipProof[]> {
  const snapshot = await registry.snapshot();
  const proofs = new Map<string, SignedLegacyOwnershipProof>();
  for (const reference of references) {
    const proof = snapshot.proofOf(reference.kind, reference.id);
    if (proof === undefined) {
      throw new Error(`缺少历史所有权 proof：${keyOf(reference)}。`);
    }
    proofs.set(`${proof.keyId}:${proof.signatureBase64url}`, proof);
  }
  return Object.freeze([...proofs.values()]);
}
