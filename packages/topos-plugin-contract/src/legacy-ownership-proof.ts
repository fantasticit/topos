export type LegacyOwnershipOwner =
  { readonly kind: 'plugin'; readonly pluginId: string } | { readonly kind: 'platform' };

export type LegacyOwnershipClaim =
  | {
      readonly kind: 'event';
      readonly id: string;
      readonly owner: Extract<LegacyOwnershipOwner, { readonly kind: 'plugin' }>;
      readonly compatVersion: string;
      readonly compatDigest: string;
    }
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly owner: LegacyOwnershipOwner;
      readonly compatVersion: string;
      readonly compatDigest: string;
    };

export interface LegacyOwnershipCatalogPayload {
  readonly schema: 'topos.legacy-ownership-catalog';
  readonly version: 1;
  readonly protocolMajor: 1;
  readonly issuer: string;
  readonly claims: readonly LegacyOwnershipClaim[];
}

export interface SignedLegacyOwnershipProof {
  readonly algorithm: 'Ed25519';
  readonly keyId: string;
  readonly payloadBase64url: string;
  readonly signatureBase64url: string;
}

export class LegacyOwnershipProofError extends Error {
  readonly code = 'LEGACY_OWNERSHIP_PROOF_INVALID';

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'LegacyOwnershipProofError';
  }
}

function fail(message: string, cause?: unknown): never {
  throw new LegacyOwnershipProofError(message, cause === undefined ? undefined : { cause });
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(raw: Record<string, unknown>, keys: readonly string[], name: string): void {
  const unknown = Object.keys(raw).filter((key) => !keys.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

function stringOf(value: unknown, name: string): string {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value !== value.trim() ||
    value.includes('\0')
  ) {
    return fail(`${name} 必须是无 NUL、无首尾空白的非空字符串。`);
  }
  return value;
}

function exactIdOf(value: unknown, name: string): string {
  const id = stringOf(value, name);
  if (id.includes('*') || id.includes('/') || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(id)) {
    return fail(`${name} 必须是无通配符的精确标识。`);
  }
  return id;
}

function ownerOf(value: unknown, name: string): LegacyOwnershipOwner {
  const raw = objectOf(value, name);
  if (raw.kind === 'platform') {
    rejectUnknown(raw, ['kind'], name);
    return Object.freeze({ kind: 'platform' });
  }
  if (raw.kind !== 'plugin') {
    return fail(`${name}.kind 必须是 plugin 或 platform。`);
  }
  rejectUnknown(raw, ['kind', 'pluginId'], name);
  return Object.freeze({ kind: 'plugin', pluginId: stringOf(raw.pluginId, `${name}.pluginId`) });
}

function claimOf(value: unknown, index: number): LegacyOwnershipClaim {
  const name = `legacyOwnership.claims[${index}]`;
  const raw = objectOf(value, name);
  const owner = ownerOf(raw.owner, `${name}.owner`);
  if (raw.kind === 'event') {
    rejectUnknown(raw, ['kind', 'id', 'owner', 'compatVersion', 'compatDigest'], name);
    if (owner.kind !== 'plugin') {
      return fail(`${name}.owner 必须是插件。`);
    }
    return Object.freeze({
      kind: 'event',
      id: exactIdOf(raw.id, `${name}.id`),
      owner,
      compatVersion: stringOf(raw.compatVersion, `${name}.compatVersion`),
      compatDigest: stringOf(raw.compatDigest, `${name}.compatDigest`),
    });
  }
  if (raw.kind !== 'tool') {
    return fail(`${name}.kind 必须是 event 或 tool。`);
  }
  rejectUnknown(raw, ['kind', 'id', 'owner', 'compatVersion', 'compatDigest'], name);
  return Object.freeze({
    kind: 'tool',
    id: exactIdOf(raw.id, `${name}.id`),
    owner,
    compatVersion: stringOf(raw.compatVersion, `${name}.compatVersion`),
    compatDigest: stringOf(raw.compatDigest, `${name}.compatDigest`),
  });
}

export function parseLegacyOwnershipCatalogPayload(text: string): LegacyOwnershipCatalogPayload {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return fail('历史所有权 catalog payload 不是合法 JSON。', error);
  }
  const raw = objectOf(value, 'legacyOwnership');
  rejectUnknown(raw, ['schema', 'version', 'protocolMajor', 'issuer', 'claims'], 'legacyOwnership');
  if (
    raw.schema !== 'topos.legacy-ownership-catalog' ||
    raw.version !== 1 ||
    raw.protocolMajor !== 1
  ) {
    return fail('历史所有权 catalog 的 schema、version 或 protocolMajor 不受支持。');
  }
  if (!Array.isArray(raw.claims)) {
    return fail('legacyOwnership.claims 必须是数组。');
  }
  const claims = raw.claims.map(claimOf);
  const keys = claims.map((claim) => `${claim.kind}:${claim.id}`);
  if (new Set(keys).size !== keys.length) {
    return fail('历史所有权 catalog 含重复或冲突 claim。');
  }
  const pluginCapsules = new Map<string, { readonly version: string; readonly digest: string }>();
  for (const claim of claims) {
    if (claim.owner.kind !== 'plugin') {
      continue;
    }
    const identity = { version: claim.compatVersion, digest: claim.compatDigest };
    const existing = pluginCapsules.get(claim.owner.pluginId);
    if (
      existing !== undefined &&
      (existing.version !== identity.version || existing.digest !== identity.digest)
    ) {
      return fail(`插件 ${claim.owner.pluginId} 的 event/tool claim 必须绑定同一 compat capsule。`);
    }
    pluginCapsules.set(claim.owner.pluginId, identity);
  }
  return Object.freeze({
    schema: raw.schema,
    version: raw.version,
    protocolMajor: raw.protocolMajor,
    issuer: stringOf(raw.issuer, 'legacyOwnership.issuer'),
    claims: Object.freeze(claims),
  });
}

export function parseSignedLegacyOwnershipProof(value: unknown): SignedLegacyOwnershipProof {
  const raw = objectOf(value, 'signedLegacyOwnershipProof');
  rejectUnknown(
    raw,
    ['algorithm', 'keyId', 'payloadBase64url', 'signatureBase64url'],
    'signedLegacyOwnershipProof',
  );
  if (raw.algorithm !== 'Ed25519') {
    return fail('signedLegacyOwnershipProof.algorithm 只支持 Ed25519。');
  }
  const base64urlOf = (candidate: unknown, name: string): string => {
    const text = stringOf(candidate, name);
    if (!/^[A-Za-z0-9_-]+$/u.test(text)) {
      return fail(`${name} 必须是无填充 base64url。`);
    }
    return text;
  };
  return Object.freeze({
    algorithm: raw.algorithm,
    keyId: stringOf(raw.keyId, 'signedLegacyOwnershipProof.keyId'),
    payloadBase64url: base64urlOf(
      raw.payloadBase64url,
      'signedLegacyOwnershipProof.payloadBase64url',
    ),
    signatureBase64url: base64urlOf(
      raw.signatureBase64url,
      'signedLegacyOwnershipProof.signatureBase64url',
    ),
  });
}
