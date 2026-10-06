import { describe, expect, it } from 'vitest';

import {
  LegacyOwnershipProofError,
  parseLegacyOwnershipCatalogPayload,
  parseSignedLegacyOwnershipProof,
} from '@/index.js';

const payload = {
  schema: 'topos.legacy-ownership-catalog',
  version: 1,
  protocolMajor: 1,
  issuer: 'topos-release',
  claims: [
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
  ],
};

describe('历史所有权 proof 契约', () => {
  it('严格解析 catalog payload 与 detached envelope', () => {
    expect(parseLegacyOwnershipCatalogPayload(JSON.stringify(payload))).toEqual(payload);
    expect(
      parseSignedLegacyOwnershipProof({
        algorithm: 'Ed25519',
        keyId: 'release-key-1',
        payloadBase64url: 'e30',
        signatureBase64url: 'c2lnbmF0dXJl',
      }),
    ).toEqual({
      algorithm: 'Ed25519',
      keyId: 'release-key-1',
      payloadBase64url: 'e30',
      signatureBase64url: 'c2lnbmF0dXJl',
    });
  });

  it.each([
    { ...payload, protocolMajor: 2 },
    { ...payload, extra: true },
    { ...payload, claims: [...payload.claims, payload.claims[0]] },
    {
      ...payload,
      claims: [
        payload.claims[0],
        {
          ...payload.claims[0],
          owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-b' },
        },
      ],
    },
    { ...payload, claims: [{ ...payload.claims[0], id: 'legacy.*' }] },
  ])('拒绝未来主版本、未知字段、重复或内部冲突 %#', (candidate) => {
    expect(() => parseLegacyOwnershipCatalogPayload(JSON.stringify(candidate))).toThrowError(
      LegacyOwnershipProofError,
    );
  });

  it('拒绝 envelope 内的未知字段和不支持的算法', () => {
    expect(() =>
      parseSignedLegacyOwnershipProof({
        algorithm: 'RSA',
        keyId: 'release-key-1',
        payloadBase64url: 'e30',
        signatureBase64url: 'c2ln',
      }),
    ).toThrowError(LegacyOwnershipProofError);
    expect(() =>
      parseSignedLegacyOwnershipProof({
        algorithm: 'Ed25519',
        keyId: 'release-key-1',
        payloadBase64url: 'e30',
        signatureBase64url: 'c2ln',
        publicKey: 'self-authored',
      }),
    ).toThrowError(LegacyOwnershipProofError);
  });

  it.each([
    { label: 'issuer', candidate: { ...payload, issuer: 'topos\0release' } },
    {
      label: 'pluginId',
      candidate: {
        ...payload,
        claims: [
          {
            ...payload.claims[0],
            owner: { kind: 'plugin', pluginId: '@topos/plugin\0fixture' },
          },
        ],
      },
    },
    {
      label: 'compatVersion',
      candidate: {
        ...payload,
        claims: [{ ...payload.claims[0], compatVersion: '1.0.0\0candidate' }],
      },
    },
    {
      label: 'compatDigest',
      candidate: {
        ...payload,
        claims: [{ ...payload.claims[0], compatDigest: 'sha256:capsule\0suffix' }],
      },
    },
  ])('拒绝 catalog $label 身份字段中的 NUL', ({ candidate }) => {
    expect(() => parseLegacyOwnershipCatalogPayload(JSON.stringify(candidate))).toThrowError(
      LegacyOwnershipProofError,
    );
  });

  it('拒绝 envelope keyId 身份字段中的 NUL', () => {
    expect(() =>
      parseSignedLegacyOwnershipProof({
        algorithm: 'Ed25519',
        keyId: 'release\0key',
        payloadBase64url: 'e30',
        signatureBase64url: 'c2ln',
      }),
    ).toThrowError(LegacyOwnershipProofError);
  });

  it('同一插件的 event/tool 必须绑定同一个 compat capsule', () => {
    const changed = {
      ...payload,
      claims: [payload.claims[0], { ...payload.claims[1], compatDigest: 'sha256:changed' }],
    };
    expect(() => parseLegacyOwnershipCatalogPayload(JSON.stringify(changed))).toThrow(
      /同一 compat capsule/u,
    );
  });

  it('同一 catalog 的 capsule identity 不接受 NUL 分隔碰撞', () => {
    const collided = {
      ...payload,
      claims: [
        { ...payload.claims[0], compatVersion: 'v\0x', compatDigest: 'y' },
        { ...payload.claims[1], compatVersion: 'v', compatDigest: 'x\0y' },
      ],
    };

    expect(() => parseLegacyOwnershipCatalogPayload(JSON.stringify(collided))).toThrowError(
      LegacyOwnershipProofError,
    );
  });
});
