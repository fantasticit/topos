import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  bootstrapPlatformLegacyOwnershipAuthority,
  createPlatformLegacyOwnershipAuthority,
  generateLegacyOwnershipCatalogPayload,
  signLegacyOwnershipCatalogPayload,
  type LegacyOwnershipProofImported,
} from '@/index.js';

function keyPair(keyId: string) {
  const keys = generateKeyPairSync('ed25519');
  return {
    keyId,
    privateKey: keys.privateKey,
    publicKeyPem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function trustAsset(keys: readonly { readonly keyId: string; readonly publicKeyPem: string }[]) {
  return JSON.stringify({
    schema: 'topos.legacy-ownership-trust-keys',
    version: 1,
    keys: keys.map((key) => ({
      keyId: key.keyId,
      algorithm: 'Ed25519',
      publicKeyPem: key.publicKeyPem,
    })),
  });
}

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-authority-'));
  const process = createProcessContext({ home: path.join(root, 'home') });
  const store = process.storage.createEventStore<LegacyOwnershipProofImported>(
    path.join(process.layout.user('local').security, 'legacy-ownership'),
  );
  return { process, root, store };
}

describe('平台历史所有权 authority', () => {
  it('只使用平台资产中的轮换公钥验签，并把 proof 追加到持久 registry', async () => {
    const oldKey = keyPair('release-2026-a');
    const currentKey = keyPair('release-2026-b');
    const one = await fixture();
    const authority = createPlatformLegacyOwnershipAuthority({
      store: one.store,
      trustAsset: trustAsset([oldKey, currentKey]),
    });
    const payload = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [
        {
          kind: 'event',
          id: 'legacy.synthetic.event',
          owner: { kind: 'plugin', pluginId: '@fixture/owner' },
          compatVersion: '1.0.0',
          compatDigest: `sha256:${'a'.repeat(64)}`,
        },
      ],
    });
    const proof = signLegacyOwnershipCatalogPayload(
      Buffer.from(payload),
      currentKey.keyId,
      currentKey.privateKey,
    );
    const oldPayload = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release-previous',
      claims: [
        {
          kind: 'tool',
          id: 'legacy.synthetic.tool',
          owner: { kind: 'platform' },
          compatVersion: '1.0.0',
          compatDigest: `sha256:${'b'.repeat(64)}`,
        },
      ],
    });
    const oldProof = signLegacyOwnershipCatalogPayload(
      Buffer.from(oldPayload),
      oldKey.keyId,
      oldKey.privateKey,
    );

    const snapshot = await authority.registry.importMany([oldProof, proof]);

    expect(authority.keyIds).toEqual(['release-2026-a', 'release-2026-b']);
    expect(snapshot.claimOf('event', 'legacy.synthetic.event')).toMatchObject({
      owner: { pluginId: '@fixture/owner' },
    });
    expect(snapshot.claimOf('tool', 'legacy.synthetic.tool')).toMatchObject({
      owner: { kind: 'platform' },
    });
    expect(await authority.registry.eventCount()).toBe(2);
    one.process.dispose();
  });

  it('未知 key 即使调用方另持同名插件信息也不能成为信任来源', async () => {
    const trusted = keyPair('release-trusted');
    const selfReported = keyPair('installed-self-reported');
    const one = await fixture();
    const authority = createPlatformLegacyOwnershipAuthority({
      store: one.store,
      trustAsset: trustAsset([trusted]),
    });
    const payload = generateLegacyOwnershipCatalogPayload({
      issuer: 'installed-plugin',
      claims: [],
    });
    const proof = signLegacyOwnershipCatalogPayload(
      Buffer.from(payload),
      selfReported.keyId,
      selfReported.privateKey,
    );

    await expect(authority.registry.import(proof)).rejects.toThrow(/keyId|不受信任/u);
    expect(await authority.registry.eventCount()).toBe(0);
    one.process.dispose();
  });

  it('发行三件套先验签入账；完全缺席保持未启用，任一残缺均 fail-closed', async () => {
    const key = keyPair('release-bootstrap');
    const one = await fixture();
    const absentRoot = path.join(one.root, 'absent-compat');
    await expect(
      bootstrapPlatformLegacyOwnershipAuthority({
        compatRoot: absentRoot,
        store: one.store,
      }),
    ).resolves.toBeUndefined();

    const partialRoot = path.join(one.root, 'partial-compat');
    await mkdir(partialRoot, { recursive: true });
    await writeFile(path.join(partialRoot, 'legacy-ownership-trust-keys.json'), trustAsset([key]));
    await expect(
      bootstrapPlatformLegacyOwnershipAuthority({
        compatRoot: partialRoot,
        store: one.store,
      }),
    ).rejects.toThrow(/同时包含/u);
    expect(await one.store.lastSeq('claims-v1')).toBe(0);

    const releaseRoot = path.join(one.root, 'release-compat');
    await mkdir(releaseRoot, { recursive: true });
    const payload = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [
        {
          kind: 'event',
          id: 'legacy.bootstrap.event',
          owner: { kind: 'plugin', pluginId: '@fixture/bootstrap' },
          compatVersion: '1.0.0',
          compatDigest: `sha256:${'c'.repeat(64)}`,
        },
      ],
    });
    const proof = signLegacyOwnershipCatalogPayload(
      Buffer.from(payload),
      key.keyId,
      key.privateKey,
    );
    await Promise.all([
      writeFile(path.join(releaseRoot, 'legacy-ownership-trust-keys.json'), trustAsset([key])),
      writeFile(path.join(releaseRoot, 'legacy-ownership-catalog.json'), payload),
      writeFile(
        path.join(releaseRoot, 'legacy-ownership-catalog.sig.json'),
        JSON.stringify({
          algorithm: proof.algorithm,
          keyId: proof.keyId,
          signatureBase64url: proof.signatureBase64url,
        }),
      ),
    ]);

    const authority = await bootstrapPlatformLegacyOwnershipAuthority({
      compatRoot: releaseRoot,
      store: one.store,
    });

    await expect(authority?.registry.snapshot()).resolves.toMatchObject({});
    expect(
      (await authority?.registry.snapshot())?.claimOf('event', 'legacy.bootstrap.event'),
    ).toBeDefined();
    expect(await one.store.lastSeq('claims-v1')).toBe(1);
    one.process.dispose();
  });

  it.each([
    ['未知顶层字段', (asset: Record<string, unknown>) => ({ ...asset, extra: true })],
    [
      '重复 keyId',
      (asset: Record<string, unknown>) => ({
        ...asset,
        keys: [...(asset.keys as unknown[]), (asset.keys as unknown[])[0]],
      }),
    ],
    [
      '非 Ed25519 公钥',
      (asset: Record<string, unknown>) => {
        const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
          .publicKey.export({ type: 'spki', format: 'pem' })
          .toString();
        return {
          ...asset,
          keys: [{ keyId: 'release-a', algorithm: 'Ed25519', publicKeyPem: rsa }],
        };
      },
    ],
  ])('%s 时 fail-closed', async (_name, mutate) => {
    const key = keyPair('release-a');
    const one = await fixture();
    const original = JSON.parse(trustAsset([key])) as Record<string, unknown>;

    expect(() =>
      createPlatformLegacyOwnershipAuthority({
        store: one.store,
        trustAsset: JSON.stringify(mutate(original)),
      }),
    ).toThrow();
    one.process.dispose();
  });
});
