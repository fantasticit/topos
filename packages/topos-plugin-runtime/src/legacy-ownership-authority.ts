import { createPublicKey, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { EventStore } from '@topos/core';
import { parseSignedLegacyOwnershipProof } from '@topos/plugin-contract';

import {
  createLegacyOwnershipRegistry,
  type LegacyOwnershipProofImported,
  type LegacyOwnershipRegistry,
} from './legacy-ownership-registry.js';

interface TrustKeyRecord {
  readonly keyId: string;
  readonly algorithm: 'Ed25519';
  readonly publicKeyPem: string;
}

export interface PlatformLegacyOwnershipAuthority {
  readonly keyIds: readonly string[];
  readonly registry: LegacyOwnershipRegistry;
}

const trustAssetName = 'legacy-ownership-trust-keys.json';
const catalogName = 'legacy-ownership-catalog.json';
const signatureName = 'legacy-ownership-catalog.sig.json';

export class LegacyOwnershipTrustAssetError extends Error {
  readonly code = 'LEGACY_OWNERSHIP_TRUST_ASSET_INVALID';

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'LegacyOwnershipTrustAssetError';
  }
}

function fail(message: string, cause?: unknown): never {
  throw new LegacyOwnershipTrustAssetError(message, cause === undefined ? undefined : { cause });
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(raw: Record<string, unknown>, expected: readonly string[], name: string): void {
  const actual = Object.keys(raw).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail(`${name} 字段不闭合。`);
  }
}

function stringOf(value: unknown, name: string, maximum: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum) {
    return fail(`${name} 必须是长度不超过 ${String(maximum)} 的非空字符串。`);
  }
  return value;
}

function trustKeyRecordOf(value: unknown, index: number): TrustKeyRecord {
  const name = `trustAsset.keys[${String(index)}]`;
  const raw = objectOf(value, name);
  exactKeys(raw, ['keyId', 'algorithm', 'publicKeyPem'], name);
  const keyId = stringOf(raw.keyId, `${name}.keyId`, 128);
  if (!/^[A-Za-z0-9._-]+$/u.test(keyId)) {
    fail(`${name}.keyId 格式无效。`);
  }
  if (raw.algorithm !== 'Ed25519') {
    fail(`${name}.algorithm 只支持 Ed25519。`);
  }
  return Object.freeze({
    keyId,
    algorithm: raw.algorithm,
    publicKeyPem: stringOf(raw.publicKeyPem, `${name}.publicKeyPem`, 8192),
  });
}

function publicKeyOf(record: TrustKeyRecord): KeyObject {
  let key: KeyObject;
  try {
    key = createPublicKey(record.publicKeyPem);
  } catch (error) {
    return fail(`历史所有权信任公钥 ${record.keyId} 无法解析。`, error);
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    fail(`历史所有权信任公钥 ${record.keyId} 不是 Ed25519。`);
  }
  return key;
}

function trustKeysOf(text: string): ReadonlyMap<string, KeyObject> {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    return fail('历史所有权平台信任资产不是有效 JSON。', error);
  }
  const raw = objectOf(value, 'trustAsset');
  exactKeys(raw, ['schema', 'version', 'keys'], 'trustAsset');
  if (raw.schema !== 'topos.legacy-ownership-trust-keys' || raw.version !== 1) {
    fail('历史所有权平台信任资产 schema 或版本不受支持。');
  }
  if (!Array.isArray(raw.keys) || raw.keys.length === 0 || raw.keys.length > 32) {
    fail('历史所有权平台信任资产必须包含 1 到 32 个公钥。');
  }
  const keys = new Map<string, KeyObject>();
  raw.keys.forEach((value, index) => {
    const record = trustKeyRecordOf(value, index);
    if (keys.has(record.keyId)) {
      fail(`历史所有权平台信任资产含重复 keyId：${record.keyId}。`);
    }
    keys.set(record.keyId, publicKeyOf(record));
  });
  return keys;
}

export function createPlatformLegacyOwnershipAuthority(options: {
  readonly store: EventStore<LegacyOwnershipProofImported>;
  readonly trustAsset: string;
}): PlatformLegacyOwnershipAuthority {
  const keys = trustKeysOf(options.trustAsset);
  return Object.freeze({
    keyIds: Object.freeze([...keys.keys()].sort()),
    registry: createLegacyOwnershipRegistry(options.store, (keyId) => keys.get(keyId)),
  });
}

async function optionalFile(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

export async function bootstrapPlatformLegacyOwnershipAuthority(options: {
  readonly compatRoot: string;
  readonly store: EventStore<LegacyOwnershipProofImported>;
}): Promise<PlatformLegacyOwnershipAuthority | undefined> {
  const [trustAsset, payload, signatureBytes] = await Promise.all([
    optionalFile(path.join(options.compatRoot, trustAssetName)),
    optionalFile(path.join(options.compatRoot, catalogName)),
    optionalFile(path.join(options.compatRoot, signatureName)),
  ]);
  const present = [trustAsset, payload, signatureBytes].filter(
    (value) => value !== undefined,
  ).length;
  if (present === 0) {
    return undefined;
  }
  if (
    present !== 3 ||
    trustAsset === undefined ||
    payload === undefined ||
    signatureBytes === undefined
  ) {
    return fail('历史所有权发行资产必须同时包含 trust keys、catalog 与 detached signature。');
  }
  let detachedSignature: unknown;
  try {
    detachedSignature = JSON.parse(signatureBytes.toString('utf8')) as unknown;
  } catch (error) {
    return fail('历史所有权 detached signature 不是有效 JSON。', error);
  }
  const signature = objectOf(detachedSignature, 'detachedSignature');
  const authority = createPlatformLegacyOwnershipAuthority({
    store: options.store,
    trustAsset: trustAsset.toString('utf8'),
  });
  const proof = parseSignedLegacyOwnershipProof({
    ...signature,
    payloadBase64url: payload.toString('base64url'),
  });
  await authority.registry.import(proof);
  return authority;
}
