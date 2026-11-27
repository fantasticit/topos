import { generateKeyPairSync, createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { inspectPublicKey } from '@/public-keys.js';
it('公钥指纹来自实际公钥字节，拒绝私钥正文', () => {
  const bytes = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' });
  const algorithm = Buffer.from('ssh-ed25519');
  const size = Buffer.alloc(4);
  size.writeUInt32BE(algorithm.length);
  const keySize = Buffer.alloc(4);
  keySize.writeUInt32BE(32);
  const wire = Buffer.concat([size, algorithm, keySize, bytes.subarray(-32)]);
  const result = inspectPublicKey(`ssh-ed25519 ${wire.toString('base64')}`);
  expect(result.fingerprint).toBe(
    `SHA256:${createHash('sha256').update(wire).digest('base64').replace(/=+$/u, '')}`,
  );
  expect(() => inspectPublicKey('-----BEGIN PRIVATE KEY-----')).toThrow();
});
