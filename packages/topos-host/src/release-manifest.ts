import { verify, type KeyObject } from 'node:crypto';
import { objectOf, onlyKeys } from './local-document.js';
import { HostError } from './errors.js';
export interface ReleaseTrustPolicy {
  readonly applicationId: string;
  readonly platform: string;
  readonly arch: string;
  readonly protocolMajor: number;
  readonly keys: ReadonlyMap<string, KeyObject>;
}
export interface VerifiedRelease {
  schemaVersion: 1;
  applicationId: string;
  version: string;
  platform: string;
  arch: string;
  protocolMajor: number;
  sha256: string;
  bytes: number;
}
function invalid(): never {
  throw new HostError(
    'UPDATE_MANIFEST_INVALID',
    '安装包签名或兼容性校验失败，请选择可信发行方提供的完整制品。',
  );
}
/** 信任根只能由组合根注入；RPC 不能提交公钥或扩展信任范围。签名覆盖原始 UTF-8 字节。 */
export function verifyReleaseManifest(
  raw: unknown,
  policy: ReleaseTrustPolicy,
  candidate: { sha256: string; bytes: number },
): VerifiedRelease {
  const envelope = objectOf(raw);
  onlyKeys(envelope, ['keyId', 'payload', 'signature']);
  if (
    typeof envelope.keyId !== 'string' ||
    typeof envelope.payload !== 'string' ||
    Buffer.byteLength(envelope.payload) > 64 * 1024 ||
    typeof envelope.signature !== 'string' ||
    envelope.signature.length > 128
  ) {
    return invalid();
  }
  const key = policy.keys.get(envelope.keyId);
  const signature = Buffer.from(envelope.signature, 'base64');
  if (
    key === undefined ||
    key.asymmetricKeyType !== 'ed25519' ||
    signature.length !== 64 ||
    signature.toString('base64') !== envelope.signature ||
    !verify(null, Buffer.from(envelope.payload), key, signature)
  ) {
    return invalid();
  }
  const manifest = objectOf(JSON.parse(envelope.payload));
  onlyKeys(manifest, [
    'schemaVersion',
    'applicationId',
    'version',
    'platform',
    'arch',
    'protocolMajor',
    'sha256',
    'bytes',
  ]);
  if (
    manifest.schemaVersion !== 1 ||
    manifest.applicationId !== policy.applicationId ||
    manifest.platform !== policy.platform ||
    manifest.arch !== policy.arch ||
    manifest.protocolMajor !== policy.protocolMajor ||
    manifest.sha256 !== candidate.sha256 ||
    manifest.bytes !== candidate.bytes ||
    typeof manifest.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/u.test(manifest.version)
  ) {
    return invalid();
  }
  return manifest as unknown as VerifiedRelease;
}
