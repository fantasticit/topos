import { createHash } from 'node:crypto';
import { ControlError } from '@topos/core/plugin-control';
export function inspectPublicKey(text: string) {
  if (Buffer.byteLength(text) > 16384) {
    throw new ControlError('INVALID_PUBLIC_KEY', '公钥内容过大，请重新选择公钥文件。');
  }
  const parts = text.trim().split(/\s+/u);
  const algorithm = parts[0];
  const encoded = parts[1];
  if (
    !['ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256'].includes(algorithm ?? '') ||
    encoded === undefined ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)
  ) {
    throw new ControlError(
      'INVALID_PUBLIC_KEY',
      '公钥格式不受支持，请选择 OpenSSH 公钥，不要提供私钥正文。',
    );
  }
  const wire = Buffer.from(encoded, 'base64');
  if (
    wire.length < 8 ||
    wire.readUInt32BE(0) !== algorithm!.length ||
    wire.subarray(4, 4 + algorithm!.length).toString() !== algorithm ||
    wire.toString('base64').replace(/=+$/u, '') !== encoded.replace(/=+$/u, '')
  ) {
    throw new ControlError('INVALID_PUBLIC_KEY', '公钥内容不完整，请重新选择有效公钥。');
  }
  if (algorithm === 'ssh-ed25519' && (wire.length !== 51 || wire.readUInt32BE(15) !== 32)) {
    throw new ControlError('INVALID_PUBLIC_KEY', '公钥长度无效，请重新选择。');
  }
  return {
    algorithm,
    fingerprint: `SHA256:${createHash('sha256').update(wire).digest('base64').replace(/=+$/u, '')}`,
    publicKey: `${algorithm} ${encoded}`,
  };
}
