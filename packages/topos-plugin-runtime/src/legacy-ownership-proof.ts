import { createHash, sign, verify, type KeyLike } from 'node:crypto';

import {
  LegacyOwnershipProofError,
  parseLegacyOwnershipCatalogPayload,
  parseSignedLegacyOwnershipProof,
  type LegacyOwnershipCatalogPayload,
  type SignedLegacyOwnershipProof,
} from '@topos/plugin-contract';

const VERIFIED_PROOF = Symbol('verified-legacy-ownership-proof');

export type LegacyOwnershipTrustKey = (keyId: string) => KeyLike | undefined;

export interface VerifiedLegacyOwnershipProof {
  readonly proof: SignedLegacyOwnershipProof;
  readonly payload: LegacyOwnershipCatalogPayload;
  readonly proofDigest: string;
  readonly [VERIFIED_PROOF]: true;
}

export function signLegacyOwnershipCatalogPayload(
  payloadBytes: Uint8Array,
  keyId: string,
  privateKey: KeyLike,
): SignedLegacyOwnershipProof {
  if (keyId.trim() === '' || keyId !== keyId.trim() || keyId.includes('\0')) {
    throw new LegacyOwnershipProofError(
      '历史所有权签名 keyId 必须是无 NUL、无首尾空白的非空字符串。',
    );
  }
  const payload = Buffer.from(payloadBytes);
  return Object.freeze({
    algorithm: 'Ed25519',
    keyId,
    payloadBase64url: payload.toString('base64url'),
    signatureBase64url: sign(null, payload, privateKey).toString('base64url'),
  });
}

function proofDigest(proof: SignedLegacyOwnershipProof): string {
  return createHash('sha256')
    .update(proof.algorithm)
    .update('\0')
    .update(proof.keyId)
    .update('\0')
    .update(proof.payloadBase64url)
    .update('\0')
    .update(proof.signatureBase64url)
    .digest('hex');
}

export function verifyLegacyOwnershipProof(
  input: SignedLegacyOwnershipProof,
  trustKey: LegacyOwnershipTrustKey,
): VerifiedLegacyOwnershipProof {
  const proof = parseSignedLegacyOwnershipProof(input);
  const publicKey = trustKey(proof.keyId);
  if (publicKey === undefined) {
    throw new LegacyOwnershipProofError(`历史所有权 proof 的 keyId 不受信任：${proof.keyId}。`);
  }
  const payloadBytes = Buffer.from(proof.payloadBase64url, 'base64url');
  const signature = Buffer.from(proof.signatureBase64url, 'base64url');
  if (!verify(null, payloadBytes, publicKey, signature)) {
    throw new LegacyOwnershipProofError('历史所有权 proof 签名验证失败。');
  }
  return Object.freeze({
    proof,
    payload: parseLegacyOwnershipCatalogPayload(payloadBytes.toString('utf8')),
    proofDigest: proofDigest(proof),
    [VERIFIED_PROOF]: true as const,
  });
}
