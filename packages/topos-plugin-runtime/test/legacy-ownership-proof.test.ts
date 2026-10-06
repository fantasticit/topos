import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, StoreError, type EventStore } from '@topos/core';
import type {
  LegacyOwnershipCatalogPayload,
  LegacyOwnershipClaim,
  SignedLegacyOwnershipProof,
} from '@topos/plugin-contract';
import { describe, expect, it, vi } from 'vitest';

import {
  LegacyOwnershipConflictError,
  LegacyOwnershipRegistryCorruptError,
  createLegacyOwnershipRegistry,
  exportLegacyOwnershipProofs,
  generateLegacyOwnershipCatalogPayload,
  importLegacyOwnershipProofsBefore,
  reconcileLegacyOwnershipManifest,
  signLegacyOwnershipCatalogPayload,
  verifyLegacyOwnershipProof,
  type LegacyOwnershipProofImported,
} from '@/index.js';

const claims: readonly LegacyOwnershipClaim[] = [
  {
    kind: 'event',
    id: 'legacy.synthetic.event',
    owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-a' },
    compatVersion: '1.0.0',
    compatDigest: 'sha256:capsule',
  },
  {
    kind: 'tool',
    id: 'legacy_synthetic_tool',
    owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-a' },
    compatVersion: '1.0.0',
    compatDigest: 'sha256:capsule',
  },
];

function signedProof(
  payload: LegacyOwnershipCatalogPayload,
  keyId = 'release-key-1',
): { readonly proof: SignedLegacyOwnershipProof; readonly publicKey: string } {
  const keys = generateKeyPairSync('ed25519');
  const bytes = Buffer.from(JSON.stringify(payload));
  return {
    proof: signLegacyOwnershipCatalogPayload(bytes, keyId, keys.privateKey),
    publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function catalog(
  nextClaims: readonly LegacyOwnershipClaim[] = claims,
): LegacyOwnershipCatalogPayload {
  return {
    schema: 'topos.legacy-ownership-catalog',
    version: 1,
    protocolMajor: 1,
    issuer: 'topos-release',
    claims: nextClaims,
  };
}

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-'));
  const process = createProcessContext({ home: root });
  const store = process.storage.createEventStore<import('@/index.js').LegacyOwnershipProofImported>(
    path.join(process.layout.user('local').security, 'legacy-ownership'),
  );
  const trust = new Map<string, string>();
  const trustKey = (keyId: string) => trust.get(keyId);
  return {
    process,
    store,
    trust,
    trustKey,
    registry: createLegacyOwnershipRegistry(store, trustKey),
  };
}

describe('历史所有权 proof 与追加式账本', () => {
  it('签名入口拒绝 keyId 身份字段中的 NUL', () => {
    const keys = generateKeyPairSync('ed25519');

    expect(() =>
      signLegacyOwnershipCatalogPayload(
        Buffer.from(JSON.stringify(catalog())),
        'release\0key',
        keys.privateKey,
      ),
    ).toThrow(/NUL/u);
  });

  it('只用外部信任锚验证原始 payload bytes', () => {
    const material = signedProof(catalog());
    const verified = verifyLegacyOwnershipProof(material.proof, (keyId) =>
      keyId === 'release-key-1' ? material.publicKey : undefined,
    );
    expect(verified.payload.claims).toEqual(claims);

    expect(() =>
      verifyLegacyOwnershipProof(
        { ...material.proof, payloadBase64url: `${material.proof.payloadBase64url}A` },
        () => material.publicKey,
      ),
    ).toThrow(/签名/u);
    expect(() => verifyLegacyOwnershipProof(material.proof, () => undefined)).toThrow(/keyId/u);
  });

  it('首次导入后持久化 tombstone，重复导入幂等，冲突 fail-closed', async () => {
    const first = await fixture();
    const material = signedProof(catalog());
    first.trust.set(material.proof.keyId, material.publicKey);
    await first.registry.import(material.proof);
    await first.registry.import(material.proof);
    expect(await first.registry.eventCount()).toBe(1);
    first.process.dispose();

    const restarted = createProcessContext({ home: first.process.home });
    const restored = createLegacyOwnershipRegistry(
      restarted.storage.createEventStore<import('@/index.js').LegacyOwnershipProofImported>(
        path.join(restarted.layout.user('local').security, 'legacy-ownership'),
      ),
      first.trustKey,
    );
    expect((await restored.snapshot()).claimOf('event', 'legacy.synthetic.event')?.owner).toEqual({
      kind: 'plugin',
      pluginId: '@topos/plugin-fixture-a',
    });

    const conflicting = signedProof(
      catalog([
        {
          ...claims[0]!,
          owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-b' },
        },
      ]),
      'release-key-2',
    );
    first.trust.set(conflicting.proof.keyId, conflicting.publicKey);
    await expect(restored.import(conflicting.proof)).rejects.toBeInstanceOf(
      LegacyOwnershipConflictError,
    );
    restarted.dispose();
  });

  it('重放时重新验证 envelope，拒绝被篡改的持久化 proof', async () => {
    const current = await fixture();
    const material = signedProof(catalog());
    current.trust.set(material.proof.keyId, material.publicKey);
    const verified = verifyLegacyOwnershipProof(material.proof, current.trustKey);
    const changedSignature = `${material.proof.signatureBase64url.startsWith('A') ? 'B' : 'A'}${material.proof.signatureBase64url.slice(1)}`;
    await current.store.append('claims-v1', [
      {
        type: 'legacy.ownership-proof.imported',
        proofDigest: verified.proofDigest,
        proof: { ...material.proof, signatureBase64url: changedSignature },
      },
    ]);

    await expect(current.registry.snapshot()).rejects.toBeInstanceOf(
      LegacyOwnershipRegistryCorruptError,
    );
    current.process.dispose();
  });

  it('重放时重算 proofDigest，拒绝账本伪造的摘要', async () => {
    const current = await fixture();
    const material = signedProof(catalog());
    current.trust.set(material.proof.keyId, material.publicKey);
    await current.store.append('claims-v1', [
      {
        type: 'legacy.ownership-proof.imported',
        proofDigest: 'sha256:wrong',
        proof: material.proof,
      },
    ]);

    await expect(current.registry.snapshot()).rejects.toBeInstanceOf(
      LegacyOwnershipRegistryCorruptError,
    );
    current.process.dispose();
  });

  it.each([
    { label: '非对象', mutate: () => null },
    {
      label: '错误 type',
      mutate: (event: LegacyOwnershipProofImported) => ({ ...event, type: 'legacy.other' }),
    },
    {
      label: '未知字段',
      mutate: (event: LegacyOwnershipProofImported) => ({ ...event, extra: true }),
    },
    {
      label: '非法 proof envelope',
      mutate: (event: LegacyOwnershipProofImported) => ({
        ...event,
        proof: { ...event.proof, algorithm: 'RSA' },
      }),
    },
    {
      label: '非法 proofDigest',
      mutate: (event: LegacyOwnershipProofImported) => ({ ...event, proofDigest: 'not-a-digest' }),
    },
  ])('重放对 $label 统一报 registry corrupt', async ({ mutate }) => {
    const current = await fixture();
    const material = signedProof(catalog());
    current.trust.set(material.proof.keyId, material.publicKey);
    const verified = verifyLegacyOwnershipProof(material.proof, current.trustKey);
    const valid: LegacyOwnershipProofImported = {
      type: 'legacy.ownership-proof.imported',
      proofDigest: verified.proofDigest,
      proof: material.proof,
    };
    await current.store.append('claims-v1', [
      mutate(valid) as unknown as LegacyOwnershipProofImported,
    ]);

    await expect(current.registry.snapshot()).rejects.toBeInstanceOf(
      LegacyOwnershipRegistryCorruptError,
    );
    current.process.dispose();
  });

  it('重启重放要求保留所有历史签名 key', async () => {
    const current = await fixture();
    const first = signedProof(catalog([claims[0]!]), 'release-key-old');
    const second = signedProof(catalog([claims[1]!]), 'release-key-current');
    current.trust.set(first.proof.keyId, first.publicKey);
    current.trust.set(second.proof.keyId, second.publicKey);
    await current.registry.import(first.proof);
    await current.registry.import(second.proof);

    const replayWithHistory = createLegacyOwnershipRegistry(current.store, current.trustKey);
    expect((await replayWithHistory.snapshot()).claimOf('tool', 'legacy_synthetic_tool')).toEqual(
      claims[1],
    );
    const replayWithoutHistory = createLegacyOwnershipRegistry(current.store, (keyId) =>
      keyId === second.proof.keyId ? second.publicKey : undefined,
    );
    await expect(replayWithoutHistory.snapshot()).rejects.toBeInstanceOf(
      LegacyOwnershipRegistryCorruptError,
    );
    current.process.dispose();
  });

  it('跨 trusted proof 的同一插件只能绑定一个 compat capsule，整批冲突不落半条事件', async () => {
    const current = await fixture();
    const first = signedProof(catalog([claims[0]!]), 'release-key-first');
    const conflicting = signedProof(
      catalog([{ ...claims[1]!, compatDigest: 'sha256:other-capsule' }]),
      'release-key-second',
    );
    current.trust.set(first.proof.keyId, first.publicKey);
    current.trust.set(conflicting.proof.keyId, conflicting.publicKey);
    await current.registry.import(first.proof);

    await expect(current.registry.import(conflicting.proof)).rejects.toBeInstanceOf(
      LegacyOwnershipConflictError,
    );
    expect(await current.registry.eventCount()).toBe(1);
    expect(
      (await current.registry.snapshot()).claimOf('tool', 'legacy_synthetic_tool'),
    ).toBeUndefined();
    current.process.dispose();
  });

  it.each([
    {
      first: { version: 'v\0x', digest: 'y' },
      second: { version: 'v', digest: 'x\0y' },
    },
    {
      first: { version: 'release\0candidate', digest: 'sha256:one' },
      second: { version: 'release', digest: 'candidate\0sha256:one' },
    },
  ])('跨 proof 的 capsule identity 不接受 NUL 分隔碰撞 %#', async ({ first, second }) => {
    const current = await fixture();
    const eventProof = signedProof(
      catalog([
        {
          ...claims[0]!,
          compatVersion: first.version,
          compatDigest: first.digest,
        },
      ]),
      'release-key-event',
    );
    const toolProof = signedProof(
      catalog([
        {
          ...claims[1]!,
          compatVersion: second.version,
          compatDigest: second.digest,
        },
      ]),
      'release-key-tool',
    );
    current.trust.set(eventProof.proof.keyId, eventProof.publicKey);
    current.trust.set(toolProof.proof.keyId, toolProof.publicKey);

    await expect(current.registry.importMany([eventProof.proof, toolProof.proof])).rejects.toThrow(
      /NUL/u,
    );
    expect(await current.registry.eventCount()).toBe(0);
    current.process.dispose();
  });

  it('同批两份 trusted proof 的插件 capsule 冲突时一份都不写入', async () => {
    const current = await fixture();
    const first = signedProof(catalog([claims[0]!]), 'release-key-first');
    const conflicting = signedProof(
      catalog([{ ...claims[1]!, compatVersion: '2.0.0', compatDigest: 'sha256:v2' }]),
      'release-key-second',
    );
    current.trust.set(first.proof.keyId, first.publicKey);
    current.trust.set(conflicting.proof.keyId, conflicting.publicKey);

    await expect(
      current.registry.importMany([first.proof, conflicting.proof]),
    ).rejects.toBeInstanceOf(LegacyOwnershipConflictError);
    expect(await current.registry.eventCount()).toBe(0);
    current.process.dispose();
  });

  it.each([
    {
      label: 'owner',
      claim: {
        ...claims[0]!,
        owner: { kind: 'plugin' as const, pluginId: '@topos/plugin-fixture-b' },
      },
    },
    { label: 'digest', claim: { ...claims[0]!, compatDigest: 'sha256:changed' } },
    { label: 'version', claim: { ...claims[0]!, compatVersion: '2.0.0' } },
  ])('拒绝同一标识的 $label 改派', async ({ claim }) => {
    const current = await fixture();
    const initial = signedProof(catalog());
    current.trust.set(initial.proof.keyId, initial.publicKey);
    await current.registry.import(initial.proof);
    const conflicting = signedProof(catalog([claim]), 'release-key-conflict');
    current.trust.set(conflicting.proof.keyId, conflicting.publicKey);

    await expect(current.registry.import(conflicting.proof)).rejects.toBeInstanceOf(
      LegacyOwnershipConflictError,
    );
    current.process.dispose();
  });

  it('CAS 写冲突后重读并重试', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-cas-'));
    const process = createProcessContext({ home: root });
    const backing = process.storage.createEventStore<
      import('@/index.js').LegacyOwnershipProofImported
    >(path.join(process.layout.user('local').security, 'legacy-ownership'));
    let attempts = 0;
    const store: EventStore<import('@/index.js').LegacyOwnershipProofImported> = {
      ...backing,
      appendIfTail: async (stream, tail, records) => {
        attempts += 1;
        if (attempts === 1) {
          throw new StoreError('WRITE_CONFLICT', 'synthetic conflict');
        }
        return backing.appendIfTail!(stream, tail, records);
      },
    };
    const material = signedProof(catalog());
    const registry = createLegacyOwnershipRegistry(store, (keyId) =>
      keyId === material.proof.keyId ? material.publicKey : undefined,
    );

    await registry.import(material.proof);

    expect(attempts).toBe(2);
    expect(await registry.eventCount()).toBe(1);
    process.dispose();
  });

  it('installed manifest 只能对账，缺 claim 不会写入，冒名 owner 被拒绝', async () => {
    const current = await fixture();
    const manifest = {
      id: '@topos/plugin-fixture-b',
      compat: {
        entry: 'dist/compat.js',
        version: '1.0.0',
        legacyEventVersions: ['1.0'],
        ownedLegacyEventTypes: ['legacy.synthetic.event', 'legacy.unclaimed.event'],
        ownedLegacyToolIds: [],
      },
    };
    const before = await current.registry.eventCount();
    const emptyResult = reconcileLegacyOwnershipManifest(
      manifest,
      { version: '1.0.0', digest: 'sha256:capsule' },
      await current.registry.snapshot(),
    );
    expect(emptyResult.compatible).toBe(false);
    expect(await current.registry.eventCount()).toBe(before);

    const material = signedProof(catalog());
    current.trust.set(material.proof.keyId, material.publicKey);
    await current.registry.import(material.proof);
    const claimedResult = reconcileLegacyOwnershipManifest(
      manifest,
      { version: '1.0.0', digest: 'sha256:capsule' },
      await current.registry.snapshot(),
    );
    expect(claimedResult).toMatchObject({ compatible: false, code: 'LEGACY_OWNER_MISMATCH' });
    current.process.dispose();
  });

  it('reconciliation 对空 ownership 引用独立 fail closed', async () => {
    const current = await fixture();

    expect(
      reconcileLegacyOwnershipManifest(
        {
          id: '@topos/plugin-fixture-a',
          compat: {
            entry: 'dist/compat.js',
            version: '1.0.0',
            legacyEventVersions: [],
            ownedLegacyEventTypes: [],
            ownedLegacyToolIds: [],
          },
        },
        { version: '1.0.0', digest: 'sha256:capsule' },
        await current.registry.snapshot(),
      ),
    ).toMatchObject({ compatible: false, code: 'LEGACY_OWNERSHIP_UNPROVEN' });
    current.process.dispose();
  });

  it('installed manifest 的 compat version 必须与既有 claim 一致', async () => {
    const current = await fixture();
    const material = signedProof(catalog());
    current.trust.set(material.proof.keyId, material.publicKey);
    await current.registry.import(material.proof);

    expect(
      reconcileLegacyOwnershipManifest(
        {
          id: '@topos/plugin-fixture-a',
          compat: {
            entry: 'dist/compat.js',
            version: '2.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.synthetic.event'],
            ownedLegacyToolIds: [],
          },
        },
        { version: '2.0.0', digest: 'sha256:capsule' },
        await current.registry.snapshot(),
      ),
    ).toMatchObject({ compatible: false, code: 'LEGACY_COMPAT_VERSION_MISMATCH' });
    current.process.dispose();
  });

  it('installed capsule 摘要必须与权威 claim 一致', async () => {
    const current = await fixture();
    const material = signedProof(catalog());
    current.trust.set(material.proof.keyId, material.publicKey);
    await current.registry.import(material.proof);
    const manifest = {
      id: '@topos/plugin-fixture-a',
      compat: {
        entry: 'dist/compat.js',
        version: '1.0.0',
        legacyEventVersions: ['1.0'],
        ownedLegacyEventTypes: ['legacy.synthetic.event'],
        ownedLegacyToolIds: [],
      },
    };

    expect(
      reconcileLegacyOwnershipManifest(
        manifest,
        { version: '1.0.0', digest: 'sha256:capsule' },
        await current.registry.snapshot(),
      ),
    ).toEqual({ compatible: true });

    expect(
      reconcileLegacyOwnershipManifest(
        manifest,
        { version: '1.0.0', digest: 'sha256:changed' },
        await current.registry.snapshot(),
      ),
    ).toMatchObject({ compatible: false, code: 'LEGACY_COMPAT_DIGEST_MISMATCH' });
    current.process.dispose();
  });

  it('portable proof 原样导出，并在 synthetic record classifier 之前导入', async () => {
    const source = await fixture();
    const material = signedProof(catalog());
    source.trust.set(material.proof.keyId, material.publicKey);
    await source.registry.import(material.proof);
    const exported = await exportLegacyOwnershipProofs(source.registry, [
      { kind: 'event', id: 'legacy.synthetic.event' },
      { kind: 'tool', id: 'legacy_synthetic_tool' },
    ]);
    expect(exported).toEqual([material.proof]);

    const target = await fixture();
    target.trust.set(material.proof.keyId, material.publicKey);
    const classifier = vi.fn(async () => 'classified');
    await expect(
      importLegacyOwnershipProofsBefore({
        proofs: exported,
        registry: target.registry,
        references: [
          { kind: 'event', id: 'legacy.synthetic.event' },
          { kind: 'tool', id: 'legacy_synthetic_tool' },
        ],
        then: classifier,
      }),
    ).resolves.toBe('classified');
    expect(classifier).toHaveBeenCalledTimes(1);

    const blocked = vi.fn(async () => 'must-not-run');
    const blockedTarget = await fixture();
    await expect(
      importLegacyOwnershipProofsBefore({
        proofs: [],
        registry: blockedTarget.registry,
        references: [{ kind: 'event', id: 'legacy.synthetic.event' }],
        then: blocked,
      }),
    ).rejects.toThrow(/缺少/u);
    expect(blocked).not.toHaveBeenCalled();

    const tamperedClassifier = vi.fn(async () => 'must-not-run');
    const tamperedTarget = await fixture();
    tamperedTarget.trust.set(material.proof.keyId, material.publicKey);
    const changedSignature = `${material.proof.signatureBase64url.startsWith('A') ? 'B' : 'A'}${material.proof.signatureBase64url.slice(1)}`;
    await expect(
      importLegacyOwnershipProofsBefore({
        proofs: [{ ...material.proof, signatureBase64url: changedSignature }],
        registry: tamperedTarget.registry,
        references: [{ kind: 'event', id: 'legacy.synthetic.event' }],
        then: tamperedClassifier,
      }),
    ).rejects.toThrow(/签名/u);
    expect(tamperedClassifier).not.toHaveBeenCalled();
    source.process.dispose();
    target.process.dispose();
    blockedTarget.process.dispose();
    tamperedTarget.process.dispose();
  });

  it('生成器对输入顺序归一化并拒绝冲突', () => {
    const forward = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims,
    });
    const reversed = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [...claims].reverse(),
    });
    expect(forward).toBe(reversed);
    expect(() =>
      generateLegacyOwnershipCatalogPayload({
        issuer: 'topos-release',
        claims: [
          claims[0]!,
          { ...claims[0]!, owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-b' } },
        ],
      }),
    ).toThrow(/冲突/u);
  });
});
