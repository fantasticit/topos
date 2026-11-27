import { generateKeyPairSync, sign } from 'node:crypto';
import { expect, it } from 'vitest';
import { verifyReleaseManifest } from '@/release-manifest.js';
it('离线签名绑定应用、平台、协议和摘要，不信任调用者附带的公钥', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const policy = {
    applicationId: 'desktop',
    platform: process.platform,
    arch: process.arch,
    protocolMajor: 2,
    keys: new Map([['release', publicKey]]),
  };
  const payload = JSON.stringify({
    schemaVersion: 1,
    applicationId: 'desktop',
    version: '2.0.0',
    platform: process.platform,
    arch: process.arch,
    protocolMajor: 2,
    sha256: 'a'.repeat(64),
    bytes: 12,
  });
  const envelope = {
    payload,
    keyId: 'release',
    signature: sign(null, Buffer.from(payload), privateKey).toString('base64'),
  };
  expect(
    verifyReleaseManifest(envelope, policy, { sha256: 'a'.repeat(64), bytes: 12 }).version,
  ).toBe('2.0.0');
  for (const invalid of [
    { ...envelope, payload: payload.replace('2.0.0', '9.0.0') },
    { ...envelope, keyId: 'unknown' },
    { ...envelope, signature: 'invalid' },
  ]) {
    expect(() =>
      verifyReleaseManifest(invalid, policy, { sha256: 'a'.repeat(64), bytes: 12 }),
    ).toThrow();
  }
  expect(() =>
    verifyReleaseManifest(
      envelope,
      { ...policy, arch: 'other' },
      { sha256: 'a'.repeat(64), bytes: 12 },
    ),
  ).toThrow();
  expect(() =>
    verifyReleaseManifest(envelope, policy, { sha256: 'b'.repeat(64), bytes: 12 }),
  ).toThrow();
});
